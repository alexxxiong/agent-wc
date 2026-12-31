//! Read-only view fallback that surfaces pinned `contact.db` entries
//! (`flag & 0x800 != 0`) missing from `SessionTable`, without writing synthetic
//! rows into `session.db`.
use crate::pagination::catalog_thread_kind;
use crate::Core;
use anyhow::{bail, Result};
use serde_json::Value;
use std::collections::BTreeMap;
use wechat_error::codes;
use wechat_profile::{ProfileReader, RawFields, SqlValue};
use wechat_protocol::GroupMutation;

const MAX_ITEMS: usize = 100_000;
const PIN_BIT: i64 = 0x800;

fn integer(fields: &RawFields, key: &str) -> Option<i64> {
    match fields.get(key) {
        Some(SqlValue::Integer(value)) => value.parse().ok(),
        _ => None,
    }
}

impl Core {
    /// Append read-only pinned chat rows from `contact.db` that do not yet have
    /// a `SessionTable` entry. Real `SessionTable` rows always take precedence
    /// (deduplicated via `thread_order`). Synthesized rows sort after pinned
    /// sessions with activity timestamps and before all unpinned chats.
    pub(crate) fn append_pinned_fallback_threads(
        &self,
        account: &str,
        reader: &ProfileReader,
        result: &mut Vec<Value>,
        thread_order: &mut BTreeMap<String, (bool, i64)>,
        encoded_bytes: &mut usize,
    ) -> Result<()> {
        let fallback: Vec<_> = reader
            .pinned_fallback_threads()?
            .into_iter()
            .filter(|thread| !thread_order.contains_key(&thread.username))
            .collect();
        if fallback.is_empty() {
            return Ok(());
        }
        for thread in &fallback {
            thread_order.insert(thread.username.clone(), (true, 0));
        }
        let rows =
            self.thread_rows(account, &fallback, reader.generation(), catalog_thread_kind)?;
        for item in rows {
            *encoded_bytes = encoded_bytes.saturating_add(serde_json::to_vec(&item)?.len());
            if *encoded_bytes > 32 * 1024 * 1024 {
                bail!(codes::PAGINATION_CAPACITY_EXCEEDED);
            }
            result.push(item);
        }
        if result.len() > MAX_ITEMS {
            bail!(codes::PAGINATION_CAPACITY_EXCEEDED);
        }
        Ok(())
    }

    /// Allow unpinning a synthesized pinned chat that is pinned in `contact.db`
    /// even when it has no `SessionTable` row yet. Pinning without a session
    /// row stays rejected.
    pub(crate) fn allow_sessionless_unpin(
        reader: &ProfileReader,
        target: &str,
        pinned: bool,
    ) -> Result<bool> {
        if pinned {
            return Ok(false);
        }
        Ok(reader
            .thread_pinned(&[target.to_owned()])?
            .get(target)
            .copied()
            .flatten()
            == Some(true))
    }

    /// Allow unpinning a synced `@chatroom` whose `ModContact` omitted field 85
    /// (`is_in_chat_room == 0` or `NULL`) as long as it is not left (`!= 2`),
    /// has group bit `0x2`, and is currently pinned (`0x800`).
    pub(crate) fn group_unpin_membership_fallback(
        fields: &RawFields,
        action: &GroupMutation,
    ) -> bool {
        if !matches!(action, GroupMutation::Pin { pinned: false, .. }) {
            return false;
        }
        integer(fields, "is_in_chat_room") != Some(2)
            && integer(fields, "flag").is_some_and(|flag| flag & 2 != 0 && flag & PIN_BIT != 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pagination::CatalogQuery;
    use std::sync::Arc;
    use wechat_profile::WriteOptions;

    fn encrypted_fixture() -> (tempfile::TempDir, Arc<Core>, std::path::PathBuf, [u8; 32]) {
        let temp = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(temp.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        }
        let profile = temp.path().join("fixture");
        let password = [42u8; 32];
        let (_, keys, _) = wechat_profile::initialize_profile(&profile, &password).unwrap();
        let store = Arc::new(wechat_store::Store::open(&temp.path().join("data")).unwrap());
        store.attach("a", &profile, true).unwrap();
        let key_path = temp.path().join("keys.json");
        keys.write_new(&key_path).unwrap();
        store.set_keys_file("a", &key_path).unwrap();
        let core = Core::new(store, None).unwrap();
        (temp, core, profile, password)
    }

    fn open_db(
        profile: &std::path::Path,
        password: &[u8; 32],
        relative: &str,
    ) -> rusqlite::Connection {
        let db = rusqlite::Connection::open(profile.join("db_storage").join(relative)).unwrap();
        assert_eq!(
            unsafe { rusqlite::ffi::sqlite3_key(db.handle(), password.as_ptr().cast(), 32) },
            0
        );
        db.execute_batch(
            "PRAGMA cipher_compatibility=4;PRAGMA cipher_page_size=4096;PRAGMA kdf_iter=256000;",
        )
        .unwrap();
        db
    }

    #[test]
    fn synthesizes_pinned_contacts_in_order_dedups_and_supports_point_reads() {
        let (_temp, core, profile, password) = encrypted_fixture();
        let contact = open_db(&profile, &password, "contact/contact.db");
        let session = open_db(&profile, &password, "session/session.db");
        contact
            .execute_batch(
                "INSERT INTO contact(id,username,flag,local_type,delete_flag,is_in_chat_room,verify_flag,nick_name,remark) VALUES
                (1,'session_pinned',2049,1,0,0,0,'Real Pinned',''),
                (2,'session_unpinned',1,1,0,0,0,'Real Normal',''),
                (3,'synth_friend',2049,1,0,0,0,'Synth Friend','Friend Remark'),
                (4,'synth_group@chatroom',2050,2,0,0,0,'Synth Group',''),
                (5,'synth_wecom@im.chatroom',2049,1,0,0,0,'Synth WeCom Group',''),
                (6,'synth_openim@openim',2049,5,0,0,0,'Synth OpenIM',''),
                (7,'synth_oa',2049,1,0,0,8,'Synth OA',''),
                (8,'filehelper',2049,1,0,0,0,'File Transfer',''),
                (9,'left_group@chatroom',2050,2,0,2,0,'Left Group',''),
                (10,'deleted_friend',2049,1,1,0,0,'Deleted Friend','');",
            )
            .unwrap();
        session
            .execute_batch(
                "INSERT INTO SessionTable(username,sort_timestamp,last_timestamp,unread_count) VALUES
                ('session_pinned',500,500,2),
                ('session_unpinned',900,900,0);",
            )
            .unwrap();
        drop(contact);
        drop(session);

        let page = core
            .catalog_page("a", "threads", None, &CatalogQuery::default())
            .unwrap();
        let items = page["items"].as_array().unwrap();
        let ids: Vec<_> = items.iter().map(|r| r["id"].as_str().unwrap()).collect();
        // Real pinned first, then synthetic pinned in deterministic ID order,
        // then unpinned sessions; deleted/left peers never appear.
        assert_eq!(
            ids,
            vec![
                "session_pinned",
                "filehelper",
                "synth_friend",
                "synth_group@chatroom",
                "synth_oa",
                "synth_openim@openim",
                "synth_wecom@im.chatroom",
                "session_unpinned",
            ]
        );
        let synth = items.iter().find(|r| r["id"] == "synth_friend").unwrap();
        assert_eq!(synth["pinned"], true);
        assert_eq!(synth["displayName"], "Friend Remark");
        assert!(synth["lastMessage"].is_null());
        assert_eq!(synth["unreadCount"], 0);
        assert_eq!(synth["badgeCount"], 0);
        assert_eq!(synth["markedUnread"], false);

        // Point read GET /threads/{id} returns 200 enriched row, not 404.
        let single = core.catalog_item("a", "threads", "synth_friend").unwrap();
        assert_eq!(single["id"], "synth_friend");
        assert_eq!(single["pinned"], true);
        assert!(single["lastMessage"].is_null());

        // Messages read GET /threads/{id}/messages returns empty items, not 404.
        let msgs = core
            .catalog_page(
                "a",
                "messages",
                Some("synth_friend"),
                &CatalogQuery::default(),
            )
            .unwrap();
        assert_eq!(msgs["items"].as_array().unwrap().len(), 0);

        // SessionTable remains untouched (still only the 2 real rows).
        let session = open_db(&profile, &password, "session/session.db");
        let count: i64 = session
            .query_row("SELECT COUNT(*) FROM SessionTable", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 2);
        drop(session);

        // First message promotes synth_friend into SessionTable -> zero duplicates.
        let session = open_db(&profile, &password, "session/session.db");
        session
            .execute(
                "INSERT INTO SessionTable(username,sort_timestamp,last_timestamp,unread_count) VALUES('synth_friend',1200,1200,0)",
                [],
            )
            .unwrap();
        drop(session);
        let promoted = core
            .catalog_page("a", "threads", None, &CatalogQuery::default())
            .unwrap();
        let promoted_ids: Vec<_> = promoted["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap())
            .collect();
        assert_eq!(
            promoted_ids
                .iter()
                .filter(|id| **id == "synth_friend")
                .count(),
            1
        );
        assert_eq!(promoted_ids[0], "synth_friend");

        // Unpinning a synthesized pinned thread removes it cleanly from /threads.
        let (location, keys) = core.profile_location_keys("a").unwrap();
        let options = WriteOptions {
            allow_plaintext: false,
            exclusive_ownership_confirmed: true,
            durable_intent_id: "unpin-test".into(),
        };
        let applied = wechat_profile::apply_contact_pin_patch(
            &location,
            &keys,
            "synth_group@chatroom",
            false,
            false,
            1300,
            &options,
        )
        .unwrap()
        .unwrap();
        assert!(applied.changed);
        assert!(!applied.session_projected);

        let after_unpin = core
            .catalog_page("a", "threads", None, &CatalogQuery::default())
            .unwrap();
        let after_ids: Vec<_> = after_unpin["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap())
            .collect();
        assert!(!after_ids.contains(&"synth_group@chatroom"));
    }
}
