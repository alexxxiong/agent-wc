//! Read-only pin state evaluation and `contact.db`-backed pinned thread
//! fallback. Keeps `session.db` untouched (no synthetic rows written to
//! `SessionTable`).
use crate::contact_catalog::ContactLookup;
use crate::projection::{apply_row, AppliedContactPin};
use crate::reader::thread_previews::{
    clawbot_chat, followed_official_account_chat, joined_group, openim_chat, ordinary_direct_chat,
};
use crate::reader::{contact_not_deleted, label, num, raw, text, ProfileReader};
use crate::{ProfileError, RawFields, Result, SqlValue, Thread};
use rusqlite::Transaction;
use std::collections::BTreeMap;

/// `contact.flag` bit of a pinned chat.
pub(crate) const PIN_BIT: u32 = 0x800;

/// Official client's holder row for folded chats; never synthesized as a chat.
const FOLD_HOLDER: &str = "@placeholder_foldgroup";

/// Evaluate the saved pin bit of one `contact` row selected with `username`,
/// `flag`, `local_type`, `delete_flag`, `is_in_chat_room`, and `verify_flag`.
///
/// Covers ordinary contacts, active `@chatroom` groups (including synced pinned
/// groups whose `ModContact` omitted field 85 `is_in_chat_room`), WeCom direct
/// chats (`@openim`), WeCom groups (`@im.chatroom`), ClawBot chats (`@weclaw`),
/// followed Official Accounts, and `filehelper`.
pub(crate) fn pinned_from_contact_row(name: &str, fields: &RawFields) -> Option<bool> {
    if !contact_not_deleted(fields) {
        return None;
    }
    let flag = num(fields, "flag").and_then(|flag| u32::try_from(flag).ok())?;
    let is_pinned = flag & PIN_BIT != 0;
    if name.ends_with("@im.chatroom") {
        return (matches!(num(fields, "local_type"), Some(1 | 2))
            && num(fields, "is_in_chat_room") != Some(2))
        .then_some(is_pinned);
    }
    if name.ends_with("@chatroom") {
        if joined_group(fields, Some(flag)) {
            return Some(is_pinned);
        }
        return group_unpinnable_fallback(fields, flag).then_some(true);
    }
    if openim_chat(name, fields)
        || clawbot_chat(name)
        || name == "filehelper"
        || ordinary_direct_chat(name, fields, Some(flag))
        || followed_official_account_chat(name, fields, Some(flag))
    {
        return Some(is_pinned);
    }
    None
}

/// Whether a `@chatroom` row without `is_in_chat_room = 1` still carries an
/// explicit pin bit on a non-left group (`is_in_chat_room != 2`, `flag & 2 != 0`).
pub(crate) fn group_unpinnable_fallback(fields: &RawFields, flag: u32) -> bool {
    matches!(num(fields, "local_type"), Some(1..=3))
        && num(fields, "is_in_chat_room") != Some(2)
        && flag & 2 != 0
        && flag & PIN_BIT != 0
}

/// Clear the `0x800` pin bit directly in `contact.db` when unpinning a
/// synthesized pinned chat that has no `SessionTable` row. Never writes to
/// `session.db`.
pub(crate) fn clear_contact_pin_without_session(
    contact_tx: Transaction<'_>,
    local_id: i64,
    flag: u32,
) -> Result<Option<AppliedContactPin>> {
    let next_flag = flag & !PIN_BIT;
    let changed = apply_row(
        &contact_tx,
        "contact",
        "id",
        SqlValue::Integer(local_id.to_string()),
        &[("flag".into(), SqlValue::Integer(next_flag.to_string()))]
            .into_iter()
            .collect(),
        true,
    )?;
    contact_tx.commit()?;
    Ok(Some(AppliedContactPin {
        local_id,
        changed,
        session_projected: false,
        cross_database_atomic: false,
    }))
}

impl ProfileReader {
    /// Read-only list of pinned chats from `contact.db` (`flag & 0x800 != 0`)
    /// across eligible contacts, groups, WeCom chats, WeCom groups, followed
    /// Official Accounts, and `filehelper`, without writing to `session.db`.
    pub fn pinned_fallback_threads(&self) -> Result<Vec<Thread>> {
        let database = self.role("contact.db", "contacts")?;
        let c = self.snapshot.open(database)?;
        let ContactLookup { from, username } = self.contact_lookup(database, &c);
        let mut statement = c.prepare(&format!(
            "SELECT c.username,c.flag,c.local_type,c.delete_flag,c.is_in_chat_room,\
             c.verify_flag,c.nick_name,c.remark \
             FROM {from} \
             WHERE typeof(c.flag)='integer' AND (c.flag & 2048)!=0 \
             ORDER BY {username} ASC"
        ))?;
        let rows = statement.query_map([], raw)?;
        let mut threads = Vec::new();
        for row in rows {
            let fields = row?;
            let name = text(&fields, "username").ok_or(ProfileError::InvalidMetadata)?;
            if name == FOLD_HOLDER {
                continue;
            }
            if pinned_from_contact_row(&name, &fields) != Some(true) {
                continue;
            }
            let mut raw_fields = BTreeMap::new();
            raw_fields.insert("status".into(), SqlValue::Integer("0".into()));
            threads.push(Thread {
                label: label(&fields, &name),
                username: name,
                unread_count: Some(0),
                hidden: Some(false),
                sort_timestamp: None,
                last_timestamp: None,
                raw_fields,
            });
        }
        Ok(threads)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{apply_contact_pin_patch, KeyFile, ProfileLocation, ReadOptions, WriteOptions};
    use rusqlite::Connection;

    fn fixture() -> (tempfile::TempDir, ProfileLocation, KeyFile, WriteOptions) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("account");
        let contact_dir = root.join("db_storage/contact");
        let session_dir = root.join("db_storage/session");
        std::fs::create_dir_all(&contact_dir).unwrap();
        std::fs::create_dir_all(&session_dir).unwrap();
        let contact = Connection::open(contact_dir.join("contact.db")).unwrap();
        contact
            .execute_batch(include_str!("layout/contact.db.sql"))
            .unwrap();
        let session = Connection::open(session_dir.join("session.db")).unwrap();
        session
            .execute_batch(include_str!("layout/session.db.sql"))
            .unwrap();
        let location = ProfileLocation::new(root).unwrap();
        let keys = KeyFile::empty("account");
        let options = WriteOptions {
            allow_plaintext: true,
            exclusive_ownership_confirmed: true,
            durable_intent_id: "intent-1".into(),
        };
        (temp, location, keys, options)
    }

    fn open_reader(location: &ProfileLocation, keys: &KeyFile) -> ProfileReader {
        ProfileReader::open(
            location.clone(),
            keys.clone(),
            ReadOptions {
                allow_plaintext: true,
                stopped_or_consistent_snapshot: true,
                ..Default::default()
            },
        )
        .unwrap()
    }

    #[test]
    fn detects_wecom_groups_filehelper_and_field85_missing_groups() {
        let (temp, location, keys, _) = fixture();
        let db =
            Connection::open(temp.path().join("account/db_storage/contact/contact.db")).unwrap();
        db.execute_batch(
            "INSERT INTO contact(id,username,flag,local_type,delete_flag,is_in_chat_room,verify_flag,nick_name,remark) VALUES
            (1,'wecom_saved@im.chatroom',2049,1,0,0,0,'WeCom Saved',''),
            (2,'wecom_unsaved@im.chatroom',2048,2,0,0,0,'WeCom Unsaved',''),
            (3,'wecom_unpinned@im.chatroom',1,1,0,0,0,'WeCom Plain',''),
            (4,'wecom_deleted@im.chatroom',2049,1,1,0,0,'WeCom Deleted',''),
            (5,'wecom_left@im.chatroom',2049,2,0,2,0,'WeCom Left',''),
            (6,'filehelper',2049,1,0,0,0,'File Transfer',''),
            (7,'missing_f85@chatroom',2050,2,0,0,0,'Synced Group',''),
            (8,'left@chatroom',2050,2,0,2,0,'Left Group',''),
            (9,'not_group@chatroom',2049,1,0,1,0,'Invalid Group',''),
            (10,'friend_pinned',2049,1,0,0,0,'Alice','Alice Remark'),
            (11,'friend_unpinned',1,1,0,0,0,'Bob',''),
            (12,'oa_pinned',2049,1,0,0,8,'News OA',''),
            (13,'wecom_peer@openim',2049,5,0,0,0,'Carol','');",
        )
        .unwrap();

        let reader = open_reader(&location, &keys);
        let ids = [
            "wecom_saved@im.chatroom",
            "wecom_unsaved@im.chatroom",
            "wecom_unpinned@im.chatroom",
            "wecom_deleted@im.chatroom",
            "wecom_left@im.chatroom",
            "filehelper",
            "missing_f85@chatroom",
            "left@chatroom",
            "not_group@chatroom",
            "friend_pinned",
            "friend_unpinned",
            "oa_pinned",
            "wecom_peer@openim",
        ]
        .map(str::to_owned);
        let pinned = reader.thread_pinned(&ids).unwrap();
        assert_eq!(pinned["wecom_saved@im.chatroom"], Some(true));
        assert_eq!(pinned["wecom_unsaved@im.chatroom"], Some(true));
        assert_eq!(pinned["wecom_unpinned@im.chatroom"], Some(false));
        assert_eq!(pinned["wecom_deleted@im.chatroom"], None);
        assert_eq!(pinned["wecom_left@im.chatroom"], None);
        assert_eq!(pinned["filehelper"], Some(true));
        assert_eq!(pinned["missing_f85@chatroom"], Some(true));
        assert_eq!(pinned["left@chatroom"], None);
        assert_eq!(pinned["not_group@chatroom"], None);
        assert_eq!(pinned["friend_pinned"], Some(true));
        assert_eq!(pinned["friend_unpinned"], Some(false));
        assert_eq!(pinned["oa_pinned"], Some(true));
        assert_eq!(pinned["wecom_peer@openim"], Some(true));

        let fallback = reader.pinned_fallback_threads().unwrap();
        let names: Vec<_> = fallback.iter().map(|t| t.username.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "filehelper",
                "friend_pinned",
                "missing_f85@chatroom",
                "oa_pinned",
                "wecom_peer@openim",
                "wecom_saved@im.chatroom",
                "wecom_unsaved@im.chatroom",
            ]
        );
        let alice = fallback
            .iter()
            .find(|t| t.username == "friend_pinned")
            .unwrap();
        assert_eq!(alice.label, "Alice Remark");
        assert_eq!(alice.unread_count, Some(0));
    }

    #[test]
    fn unpin_without_session_clears_contact_flag_without_dirty_session_write() {
        let (temp, location, keys, options) = fixture();
        let contact_db = temp.path().join("account/db_storage/contact/contact.db");
        let session_db = temp.path().join("account/db_storage/session/session.db");
        let contact = Connection::open(&contact_db).unwrap();
        contact
            .execute_batch(
                "INSERT INTO contact(id,username,flag,local_type,delete_flag,is_in_chat_room) VALUES
                (1,'peer_no_session',2049,1,0,0),
                (2,'group_no_f85@chatroom',2050,2,0,0);",
            )
            .unwrap();
        drop(contact);

        // Pinning a peer without a SessionTable row remains rejected (None).
        assert!(apply_contact_pin_patch(
            &location,
            &keys,
            "peer_no_session",
            true,
            false,
            200,
            &options,
        )
        .unwrap()
        .is_none());

        // Unpinning clears 0x800 in contact.db without touching SessionTable.
        for (name, expected_flag) in [("peer_no_session", 1_i64), ("group_no_f85@chatroom", 2_i64)]
        {
            let applied =
                apply_contact_pin_patch(&location, &keys, name, false, false, 200, &options)
                    .unwrap()
                    .expect("unpin should succeed without session row");
            assert!(applied.changed);
            assert!(!applied.session_projected);
            let contact = Connection::open(&contact_db).unwrap();
            let flag: i64 = contact
                .query_row(
                    "SELECT flag FROM contact WHERE username=?1",
                    [name],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(flag, expected_flag, "{name}");
        }
        let session = Connection::open(&session_db).unwrap();
        let session_count: i64 = session
            .query_row("SELECT COUNT(*) FROM SessionTable", [], |row| row.get(0))
            .unwrap();
        assert_eq!(session_count, 0);
    }
}
