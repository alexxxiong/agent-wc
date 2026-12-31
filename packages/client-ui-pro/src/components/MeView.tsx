import { memo, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Compass, Image as ImageIcon, Loader2, QrCode, RefreshCw, Save, Sparkles, Trash2 } from "lucide-react";
import type { OwnProfileGender, OwnQrCodeStyle } from "@agent-wechat/shared";
import { bumpOwnAvatarCache } from "../lib/avatar-runtime.ts";
import { useConnection } from "../lib/connection-context.tsx";
import { dragRegionProps } from "../lib/window-drag.ts";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

export const MeView = memo(function MeView() {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const setMomentsSubView = useUiStore((s) => s.setMomentsSubView);
  const showToast = useUiStore((s) => s.showToast);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const profileQuery = useQuery({
    queryKey: ["own-profile", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.ownProfile(activeAccountId!),
  });

  const statusQuery = useQuery({
    queryKey: ["own-text-status", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.ownTextStatus(activeAccountId!),
  });

  const iconsQuery = useQuery({
    queryKey: ["text-status-icons", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    staleTime: 300_000,
    queryFn: () => connection!.client.textStatusIcons(activeAccountId!),
  });

  const profile = profileQuery.data;

  const [nickname, setNickname] = useState("");
  const [signature, setSignature] = useState("");
  const [patSuffix, setPatSuffix] = useState("");
  const [gender, setGender] = useState<OwnProfileGender>("unspecified");
  const [country, setCountry] = useState("");
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [statusText, setStatusText] = useState("");
  const [statusIconId, setStatusIconId] = useState("1011");
  const [statusVisibility, setStatusVisibility] = useState<"everyone" | "only_me">("everyone");
  const [qrStyle, setQrStyle] = useState<OwnQrCodeStyle>("classic");
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [ownAvatarBlobUrl, setOwnAvatarBlobUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setNickname(profile.nickname || "");
    setSignature(profile.signature || "");
    setPatSuffix(profile.patSuffix || "");
    setGender(profile.gender || "unspecified");
    setCountry(profile.region?.country || "");
    setProvince(profile.region?.province || "");
    setCity(profile.region?.city || "");
  }, [profile]);

  useEffect(() => {
    if (statusQuery.data?.status) {
      setStatusText(statusQuery.data.status.text || "");
      setStatusIconId(statusQuery.data.status.iconId || "1011");
    }
  }, [statusQuery.data]);

  const loadOwnMedia = async () => {
    if (!connection || !activeAccountId) return;
    try {
      const av = await connection.client.ownAvatar(activeAccountId);
      const copy = new Uint8Array(av.bytes.byteLength);
      copy.set(av.bytes);
      setOwnAvatarBlobUrl(URL.createObjectURL(new Blob([copy], { type: av.contentType || "image/jpeg" })));
    } catch {
      // Optional when avatar is unset
    }
    try {
      const cov = await connection.client.ownCover(activeAccountId);
      const copy = new Uint8Array(cov.bytes.byteLength);
      copy.set(cov.bytes);
      setCoverUrl(URL.createObjectURL(new Blob([copy], { type: cov.contentType || "image/jpeg" })));
    } catch {
      // Optional when cover is unset
    }
  };

  const handleLoadQr = async (reset = false) => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      const qr = reset
        ? await connection.client.resetOwnQrCode(activeAccountId, { style: qrStyle })
        : await connection.client.ownQrCode(activeAccountId, { style: qrStyle });
      const copy = new Uint8Array(qr.bytes.byteLength);
      copy.set(qr.bytes);
      setQrUrl(URL.createObjectURL(new Blob([copy], { type: qr.contentType || "image/png" })));
      if (reset) showToast("已重置个人二维码");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "获取个人二维码失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      await connection.client.updateOwnProfile(activeAccountId, {
        nickname: nickname.trim() || undefined,
        signature: signature.trim(),
        patSuffix: patSuffix.trim(),
        gender,
        region: { country: country.trim(), province: province.trim(), city: city.trim() },
      });
      void queryClient.invalidateQueries({ queryKey: ["own-profile", activeAccountId] });
      showToast("个人资料已保存");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存个人资料失败");
    } finally {
      setBusy(false);
    }
  };

  const handleUploadAvatar = async (file: File) => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await connection.client.updateOwnAvatar(activeAccountId, bytes, file.type || "image/jpeg");
      bumpOwnAvatarCache(activeAccountId);
      await loadOwnMedia();
      void queryClient.invalidateQueries({ queryKey: ["own-profile", activeAccountId] });
      showToast("个人头像已更新");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "更新头像失败");
    } finally {
      setBusy(false);
    }
  };

  const handleUploadCover = async (file: File) => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await connection.client.updateOwnCover(activeAccountId, bytes, { contentType: file.type || "image/jpeg", offset: 0 });
      await loadOwnMedia();
      showToast("朋友圈封面已更新");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "更新封面失败");
    } finally {
      setBusy(false);
    }
  };

  const handlePublishStatus = async () => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      await connection.client.setOwnTextStatus(
        activeAccountId,
        {
          iconId: statusIconId,
          text: statusText.trim() || "在线",
          visibility: statusVisibility === "only_me" ? { kind: "only_me" } : { kind: "everyone" },
        },
        `status-${crypto.randomUUID()}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["own-text-status", activeAccountId] });
      showToast("24 小时个人状态已发布");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发布状态失败");
    } finally {
      setBusy(false);
    }
  };

  const handleClearStatus = async () => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      await connection.client.clearOwnTextStatus(activeAccountId);
      setStatusText("");
      void queryClient.invalidateQueries({ queryKey: ["own-text-status", activeAccountId] });
      showToast("已结束当前状态");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "清除状态失败");
    } finally {
      setBusy(false);
    }
  };

  const allIcons = (iconsQuery.data?.groups ?? []).flatMap((g) => g.icons).slice(0, 24);

  return (
    <main data-testid="me-view" className="flex min-w-0 flex-1 flex-col bg-chat">
      <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-6">
        <h2 className="text-[15px] font-semibold text-ink">个人资料与状态</h2>
        <div className="flex items-center gap-2">
          {profile?.username && (
            <button
              type="button"
              onClick={() => {
                setMomentsSubView({ kind: "album", username: profile.username });
                setActiveNav("moments");
              }}
              className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink"
            >
              <Compass className="h-3.5 w-3.5" /> 我的朋友圈相册
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void profileQuery.refetch();
              void loadOwnMedia();
            }}
            className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink-2 hover:text-ink"
          >
            <RefreshCw className="h-3 w-3" /> 刷新
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        {profileQuery.isLoading ? (
          <div className="flex h-full items-center justify-center text-[13px] text-ink-3">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载个人资料…
          </div>
        ) : (
          <div className="mx-auto max-w-[700px] space-y-6">
            {/* Avatar & Moments Cover */}
            <section className="overflow-hidden rounded-[12px] border border-line bg-panel">
              <div className="relative h-[132px] bg-soft-2">
                {coverUrl ? (
                  <img src={coverUrl} alt="朋友圈封面" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-[12px] text-ink-3">朋友圈封面</div>
                )}
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className="absolute right-3 bottom-3 flex h-7 items-center gap-1 rounded-[7px] bg-black/65 px-2.5 text-[12px] text-white hover:bg-black/80"
                >
                  <ImageIcon className="h-3.5 w-3.5" /> 更换封面
                </button>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadCover(f);
                    e.target.value = "";
                  }}
                />
              </div>

              <div className="flex items-center gap-4 p-5">
                <div className="relative">
                  {ownAvatarBlobUrl ? (
                    <img src={ownAvatarBlobUrl} alt="我的头像" className="h-[64px] w-[64px] rounded-[10px] object-cover" />
                  ) : (
                    <ProAvatar accountId={activeAccountId} username={profile?.username} name={profile?.nickname} size={64} radius={10} isOwn />
                  )}
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    title="更换头像"
                    className="absolute -right-1 -bottom-1 grid h-6 w-6 place-items-center rounded-full bg-ink text-ink-inv shadow"
                  >
                    <Camera className="h-3 w-3" />
                  </button>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadAvatar(f);
                      e.target.value = "";
                    }}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[18px] font-semibold text-ink">{profile?.nickname || activeAccountId}</div>
                  <div className="tnum text-[12px] text-ink-3">微信号：{profile?.alias || profile?.username || "-"}</div>
                </div>
              </div>
            </section>

            {/* Profile Form */}
            <form onSubmit={(e) => void handleSaveProfile(e)} className="rounded-[12px] border border-line bg-panel p-5">
              <div className="mb-4 text-[14px] font-semibold text-ink">基本信息</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[12px] text-ink-3">昵称</label>
                  <input
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-line bg-field px-3 text-[13px] text-ink outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-ink-3">性别</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as OwnProfileGender)}
                    className="h-9 w-full rounded-[8px] border border-line bg-field px-3 text-[13px] text-ink outline-none"
                  >
                    <option value="unspecified">未设置</option>
                    <option value="male">男</option>
                    <option value="female">女</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[12px] text-ink-3">个性签名</label>
                  <input
                    value={signature}
                    onChange={(e) => setSignature(e.target.value)}
                    placeholder="填写个性签名…"
                    className="h-9 w-full rounded-[8px] border border-line bg-field px-3 text-[13px] text-ink outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-ink-3">拍一拍后缀</label>
                  <input
                    value={patSuffix}
                    onChange={(e) => setPatSuffix(e.target.value)}
                    placeholder="如：的西瓜"
                    className="h-9 w-full rounded-[8px] border border-line bg-field px-3 text-[13px] text-ink outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="mb-1 block text-[12px] text-ink-3">国家</label>
                    <input
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="h-9 w-full rounded-[8px] border border-line bg-field px-2 text-[12px] text-ink outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[12px] text-ink-3">省</label>
                    <input
                      value={province}
                      onChange={(e) => setProvince(e.target.value)}
                      className="h-9 w-full rounded-[8px] border border-line bg-field px-2 text-[12px] text-ink outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[12px] text-ink-3">市</label>
                    <input
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="h-9 w-full rounded-[8px] border border-line bg-field px-2 text-[12px] text-ink outline-none"
                    />
                  </div>
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-8 items-center gap-1.5 rounded-[7px] px-4 text-[12px] font-medium"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  <Save className="h-3.5 w-3.5" /> 保存资料
                </button>
              </div>
            </form>

            {/* 24h Personal Text Status */}
            <section className="rounded-[12px] border border-line bg-panel p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <Sparkles className="h-4 w-4 text-accent-ink" /> 24 小时个人状态
                </div>
                {statusQuery.data?.status && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleClearStatus()}
                    className="flex h-7 items-center gap-1 rounded-[6px] bg-danger/10 px-2.5 text-[12px] text-danger"
                  >
                    <Trash2 className="h-3 w-3" /> 结束状态
                  </button>
                )}
              </div>

              <div className="mb-3 flex flex-wrap gap-1.5">
                {allIcons.length > 0
                  ? allIcons.map((ic) => (
                      <button
                        key={ic.id}
                        type="button"
                        onClick={() => setStatusIconId(ic.id)}
                        className={`rounded-[7px] px-2.5 py-1 text-[12px] ${
                          statusIconId === ic.id ? "bg-accent text-accent-fg" : "bg-soft text-ink-2 hover:text-ink"
                        }`}
                      >
                        {ic.label || ic.id}
                      </button>
                    ))
                  : ["1011", "1012", "1021", "1026"].map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setStatusIconId(id)}
                        className={`rounded-[7px] px-2.5 py-1 text-[12px] ${statusIconId === id ? "bg-accent text-accent-fg" : "bg-soft text-ink-2"}`}
                      >
                        状态 #{id}
                      </button>
                    ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  value={statusText}
                  onChange={(e) => setStatusText(e.target.value)}
                  placeholder="说点什么，24 小时内有效…"
                  className="h-9 min-w-[200px] flex-1 rounded-[8px] border border-line bg-field px-3 text-[13px] text-ink outline-none"
                />
                <select
                  value={statusVisibility}
                  onChange={(e) => setStatusVisibility(e.target.value as "everyone" | "only_me")}
                  className="h-9 rounded-[8px] border border-line bg-field px-2.5 text-[12px] text-ink"
                >
                  <option value="everyone">所有好友可见</option>
                  <option value="only_me">仅自己可见</option>
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePublishStatus()}
                  className="h-9 rounded-[8px] px-4 text-[12px] font-medium"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  发布状态
                </button>
              </div>
            </section>

            {/* Personal QR Code */}
            <section className="rounded-[12px] border border-line bg-panel p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                  <QrCode className="h-4 w-4 text-accent-ink" /> 个人二维码名片
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={qrStyle}
                    onChange={(e) => setQrStyle(e.target.value as OwnQrCodeStyle)}
                    className="h-7 rounded-[6px] border border-line bg-field px-2 text-[12px] text-ink"
                  >
                    <option value="classic">经典样式</option>
                    <option value="colorful">彩色样式</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLoadQr(false)}
                    className="h-7 rounded-[6px] bg-soft px-2.5 text-[12px] text-ink"
                  >
                    获取二维码
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleLoadQr(true)}
                    className="h-7 rounded-[6px] bg-danger/10 px-2.5 text-[12px] text-danger"
                  >
                    重置链接
                  </button>
                </div>
              </div>
              {qrUrl ? (
                <div className="flex justify-center py-2">
                  <img src={qrUrl} alt="个人二维码" className="h-[200px] w-[200px] rounded-[10px] border border-line bg-white p-2 object-contain" />
                </div>
              ) : (
                <p className="text-[12px] text-ink-3">点击右上角「获取二维码」实时拉取个人加好友名片二维码</p>
              )}
            </section>
          </div>
        )}
      </div>
    </main>
  );
});
