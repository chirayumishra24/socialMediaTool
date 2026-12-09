"use client";

import { useState, useCallback, useEffect } from "react";
import {
  Send,
  Image as ImageIcon,
  Calendar,
  Hash,
  Sparkles,
  Loader2,
  Check,
  X,
  Eye,
  Clock,
  AlertCircle,
  ChevronDown,
  Layers,
  Heart,
  MessageCircle,
  Share2,
  Bookmark,
  Smartphone,
  Flame,
  ThumbsUp,
  Globe,
  MoreHorizontal,
  MessageSquare,
  Upload,
} from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { useAccount } from "@/lib/AccountContext";
import { hashtagLift } from "@/lib/post-metrics";

const PLATFORM_OPTIONS = [
  { id: "instagram", label: "Instagram", icon: "IG", color: "from-pink-500 via-rose-500 to-purple-600", maxCaption: 2200 },
  { id: "facebook", label: "Facebook", icon: "FB", color: "from-blue-600 to-indigo-600", maxCaption: 63206 },
];

const PLATFORM_LABEL = { instagram: "Instagram", facebook: "Facebook" };

const VIDEO_URL = /\.(mp4|mov|m4v)(\?.*)?$/i;
const MAX_CAROUSEL_ITEMS = 10;
// Vercel refuses request bodies over 4.5 MB, so larger files go straight to Storage.
const DIRECT_UPLOAD_THRESHOLD = 4 * 1024 * 1024;

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  return data;
}

/**
 * Host a picked file at a public URL Meta can fetch.
 * Small files go through /api/media/upload; large ones are PUT straight to
 * Storage with a signed URL and then finalized by the server.
 */
async function hostFile(file, accountId) {
  if (file.size <= DIRECT_UPLOAD_THRESHOLD) {
    const form = new FormData();
    form.append("file", file);
    form.append("accountId", accountId);
    const res = await fetch("/api/media/upload", { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) throw new Error(data.error || "Could not host this file for publishing.");
    return data;
  }

  const signed = await postJson("/api/media/upload", {
    action: "sign", name: file.name, type: file.type, size: file.size, accountId,
  });
  let put;
  try {
    put = await fetch(signed.uploadUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
  } catch {
    throw new Error("The browser could not send this file to storage. Files over 4 MB need the storage CORS setup in docs/storage-cors.md.");
  }
  if (!put.ok) throw new Error(`Storage refused the upload (HTTP ${put.status}). Try again.`);
  return postJson("/api/media/upload", { action: "finalize", path: signed.path, accountId });
}

const IDLE_TAGS = { accountId: null, status: "idle", tags: [], error: null };

export default function PostComposer({ onPublished, initialContent = "", prefillDate = "", postToEdit = null }) {
  const toast = useToast();
  const { activeAccount } = useAccount();
  const [caption, setCaption] = useState(initialContent);
  const [selectedPlatforms, setSelectedPlatforms] = useState(["instagram"]);
  // One item = photo or Reel; two or more = carousel. `url` is the public,
  // Meta-fetchable address (empty while uploading); `preview` is only for display.
  const [mediaItems, setMediaItems] = useState([]); // [{ id, url, preview, isVideo, uploading }]
  const [imageError, setImageError] = useState(false);
  const [urlIsVideo, setUrlIsVideo] = useState(false);
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [scheduling, setScheduling] = useState(Boolean(prefillDate));
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().split("T")[0];
  const [scheduledDate, setScheduledDate] = useState(prefillDate || tomorrow);
  const [scheduledTime, setScheduledTime] = useState("10:00");
  const [publishing, setPublishing] = useState(false);
  const [enhancing, setEnhancing] = useState(false);
  // Hashtag suggestions, measured from this account's own posts. Loaded on
  // request (it costs Graph API calls) and keyed by account.
  const [tagSuggest, setTagSuggest] = useState(IDLE_TAGS);
  const tags = tagSuggest.accountId === activeAccount.id ? tagSuggest : IDLE_TAGS;
  const [previewPlatform, setPreviewPlatform] = useState("instagram");

  const cover = mediaItems[0] || null;
  const mediaPreview = cover?.preview || "";
  const isVideo = Boolean(cover?.isVideo);
  const uploading = mediaItems.some((i) => i.uploading);
  const readyUrls = mediaItems.map((i) => i.url).filter(Boolean);
  const mediaKind = mediaItems.length > 1 ? "carousel" : cover ? (isVideo ? "video" : "image") : "none";
  const carouselHasVideo = mediaKind === "carousel" && mediaItems.some((i) => i.isVideo);

  useEffect(() => {
    if (initialContent) setCaption(initialContent);
    if (prefillDate) {
      setScheduledDate(prefillDate);
      setScheduling(true);
    }
    if (postToEdit) {
      if (postToEdit.caption || postToEdit.content) setCaption(postToEdit.caption || postToEdit.content);
      const media = postToEdit.mediaUrl || postToEdit.thumbnail || postToEdit.url;
      if (media) {
        setMediaItems([{
          id: "edit",
          url: media,
          preview: media,
          isVideo: Boolean(postToEdit.isVideo || VIDEO_URL.test(media)),
          uploading: false,
        }]);
      }
    }
  }, [initialContent, prefillDate, postToEdit]);

  const togglePlatform = (platformId) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platformId)
        ? prev.filter((p) => p !== platformId)
        : [...prev, platformId]
    );
  };

  const addTagToCaption = (tag) => {
    if (caption.includes(tag)) return;
    setCaption((prev) => (prev ? `${prev.trim()} ${tag}` : tag));
  };

  const extractHashtags = (text) => text.match(/#[\w]+/g) || [];

  const loadTagSuggestions = async () => {
    const accountId = activeAccount.id;
    setTagSuggest({ accountId, status: "loading", tags: [], error: null });
    try {
      const data = await postJson("/api/meta/instagram/scrape", { username: activeAccount.defaultUsername, accountId });
      // Only tags that beat the account's average, on at least two posts.
      const ranked = hashtagLift(data.posts || [], { limit: 8 })
        .filter((t) => t.lift >= 1)
        .map((t) => ({ ...t, tag: t.tag.startsWith("#") ? t.tag : `#${t.tag}` }));
      setTagSuggest({ accountId, status: "done", tags: ranked, error: null });
    } catch (err) {
      setTagSuggest({ accountId, status: "error", tags: [], error: err.message });
    }
  };
  const charLimit = Math.min(...selectedPlatforms.map((p) => PLATFORM_OPTIONS.find((o) => o.id === p)?.maxCaption || 2200));
  const progressPercent = Math.min(100, (caption.length / charLimit) * 100);

  const handleEnhanceCaption = async () => {
    if (!caption.trim()) {
      toast.warning("Empty Caption", "Type a basic caption first before enhancing.");
      return;
    }
    setEnhancing(true);
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          keyword: caption.substring(0, 200),
          format: selectedPlatforms.includes("instagram") ? "instagram_caption" : "facebook_post",
          style: "engaging",
          audience: "general",
          accountId: activeAccount.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.script) throw new Error(data.error || "No caption came back. Your text is unchanged.");
      setCaption(data.script);
      toast.ai("Caption Enhanced", "Rewritten in this account's brand voice.");
    } catch (err) {
      console.error("Caption enhancement failed:", err);
      toast.error("Enhancement Failed", err.message);
    } finally {
      setEnhancing(false);
    }
  };

  const handlePublish = async () => {
    if (!caption.trim() || selectedPlatforms.length === 0) {
      toast.warning("Incomplete Post", "Add a caption and select at least one platform.");
      return;
    }

    if (uploading) {
      toast.warning("Still Uploading", "Wait for the media upload to finish before publishing.");
      return;
    }

    if (selectedPlatforms.includes("instagram") && readyUrls.length === 0) {
      toast.warning("Media Required", "Instagram posts need an image or video. Upload one or paste a public URL.");
      return;
    }

    if (carouselHasVideo && selectedPlatforms.includes("facebook")) {
      toast.warning("Facebook Can't Take This Carousel", "Facebook multi-photo posts accept images only. Remove the video or untick Facebook.");
      return;
    }

    setPublishing(true);

    try {
      const body = {
        caption: caption.trim(),
        platforms: selectedPlatforms,
        accountId: activeAccount.id,
      };
      if (mediaKind === "carousel") {
        body.mediaType = "carousel";
        body.mediaUrls = readyUrls;
      } else if (mediaKind !== "none") {
        body.mediaType = mediaKind;
        body.mediaUrl = readyUrls[0];
      }

      if (scheduling && scheduledDate && scheduledTime) {
        body.scheduledAt = new Date(`${scheduledDate}T${scheduledTime}`).toISOString();
      }

      const endpoint = scheduling ? "/api/meta/schedule" : "/api/meta/publish";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json().catch(() => ({}));

      // /api/meta/publish returns `errors: [{ platform, error }]` — the
      // per-platform reason is far more useful than the status code.
      const errorDetail = Array.isArray(data.errors) && data.errors.length > 0
        ? data.errors.map((e) => `${PLATFORM_LABEL[e.platform] || e.platform}: ${e.error}`).join(" | ")
        : data.error;

      if (!res.ok) {
        toast.error(scheduling ? "Scheduling Failed" : "Nothing Was Published", errorDetail || "Could not publish post.");
        console.error("[PostComposer] Publish failed:", data);
      } else if (data.outcome === "partial") {
        // Some platforms have the post. Re-publishing would duplicate it there.
        const live = (data.results || []).map((r) => PLATFORM_LABEL[r.platform] || r.platform).join(", ");
        toast.warning(
          "Partly Published",
          `Live on ${live}. Not posted — ${errorDetail}. Don't publish again to ${live}; it's already there.`
        );
        if (onPublished) onPublished(data);
      } else {
        const msg = scheduling
          ? `Scheduled for ${new Date(body.scheduledAt).toLocaleString()}`
          : "Published to connected channels!";
        toast.success(scheduling ? "Post Scheduled" : "Post Published", msg);
        if (onPublished) onPublished(data);
      }
    } catch (err) {
      toast.error("Network Error", err.message || "Request failed.");
    } finally {
      setPublishing(false);
    }
  };

  // A picked file has to be hosted before it can be published: Instagram's
  // container endpoint takes a URL that Meta's servers download, so the local
  // object-URL preview is only ever for display.
  const handleMediaUpload = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = ""; // allow picking the same file again
    if (picked.length === 0) return;
    setImageError(false);

    const room = MAX_CAROUSEL_ITEMS - mediaItems.length;
    if (room <= 0) {
      toast.warning("Carousel Full", `A carousel holds at most ${MAX_CAROUSEL_ITEMS} items.`);
      return;
    }
    if (picked.length > room) {
      toast.warning("Carousel Full", `Only the first ${room} file${room === 1 ? "" : "s"} were added — a carousel holds ${MAX_CAROUSEL_ITEMS}.`);
    }
    const files = picked.slice(0, room);

    const added = files.map((file, i) => ({
      id: `${Date.now()}-${i}-${file.name}`,
      file,
      url: "",
      preview: URL.createObjectURL(file),
      isVideo: file.type.startsWith("video/") || VIDEO_URL.test(file.name),
      uploading: true,
    }));
    setMediaItems((prev) => [...prev, ...added.map(({ file, ...item }) => item)]);

    let hosted = 0;
    const warnings = [];
    // One at a time: a carousel of large videos in parallel would saturate the uplink.
    for (const item of added) {
      try {
        const data = await hostFile(item.file, activeAccount.id);
        setMediaItems((prev) => prev.map((m) => (m.id === item.id ? { ...m, url: data.url, uploading: false } : m)));
        hosted += 1;
        if (data.aspectWarning) warnings.push(`${item.file.name}: ${data.aspectWarning}`);
      } catch (err) {
        URL.revokeObjectURL(item.preview);
        setMediaItems((prev) => prev.filter((m) => m.id !== item.id));
        toast.error("Upload Failed", `${item.file.name}: ${err.message || "Could not upload this file."}`);
      }
    }

    if (warnings.length) {
      toast.warning("Media Ready — check framing", warnings.join(" "));
    } else if (hosted) {
      toast.success("Media Ready", `${hosted} file${hosted === 1 ? "" : "s"} hosted where Instagram can fetch ${hosted === 1 ? "it" : "them"}.`);
    }
  };

  const handleApplyUrl = () => {
    const cleanUrl = urlInput.trim();
    if (!cleanUrl) return;
    if (mediaItems.length >= MAX_CAROUSEL_ITEMS) {
      toast.warning("Carousel Full", `A carousel holds at most ${MAX_CAROUSEL_ITEMS} items.`);
      return;
    }
    setImageError(false);
    setMediaItems((prev) => [...prev, {
      id: `url-${Date.now()}`,
      url: cleanUrl,
      preview: cleanUrl,
      isVideo: urlIsVideo || VIDEO_URL.test(cleanUrl),
      uploading: false,
    }]);
    setShowUrlModal(false);
    setUrlInput("");
    setUrlIsVideo(false);
    toast.success("Media Attached", "External media URL linked to post.");
  };

  const removeMediaItem = (id) => {
    const item = mediaItems.find((m) => m.id === id);
    if (item?.preview?.startsWith("blob:")) URL.revokeObjectURL(item.preview);
    setImageError(false);
    setMediaItems((prev) => prev.filter((m) => m.id !== id));
  };

  const clearMedia = () => {
    for (const m of mediaItems) if (m.preview?.startsWith("blob:")) URL.revokeObjectURL(m.preview);
    setMediaItems([]);
    setImageError(false);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 animate-fade-in">
      {/* Left Column: Post Editor & Controls */}
      <div className="lg:col-span-7 space-y-6">
        {/* Platform Selector */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-sm">
          <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">
            Target Channels
          </label>
          <div className="flex flex-wrap gap-3">
            {PLATFORM_OPTIONS.map((platform) => {
              const selected = selectedPlatforms.includes(platform.id);
              return (
                <button
                  key={platform.id}
                  onClick={() => togglePlatform(platform.id)}
                  className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer border ${
                    selected
                      ? `bg-gradient-to-r ${platform.color} text-white border-transparent shadow-md`
                      : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
                  }`}
                >
                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-white/20">
                    {platform.icon}
                  </span>
                  <span>{platform.label}</span>
                  {selected && <Check className="w-3.5 h-3.5" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Caption Editor */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Caption &amp; Copy
            </label>
            <button
              onClick={handleEnhanceCaption}
              disabled={enhancing || !caption.trim()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 text-white text-[11px] font-bold hover:shadow-md transition-all cursor-pointer disabled:opacity-50"
            >
              {enhancing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
              <span>AI Polish &amp; Hooks</span>
            </button>
          </div>

          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Write your high-impact caption here... Add #hashtags or use AI Polish"
            rows={7}
            maxLength={charLimit}
            className="w-full p-4 rounded-2xl bg-slate-50/70 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 resize-none leading-relaxed"
          />

          {/* Hashtag Quick Insertion Cloud */}
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider flex items-center gap-1">
                <Hash className="w-3 h-3 text-indigo-500" /> Tags that work for @{activeAccount.defaultUsername}
              </span>
              <button
                onClick={loadTagSuggestions}
                disabled={tags.status === "loading"}
                className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer disabled:opacity-50 flex items-center gap-1"
              >
                {tags.status === "loading" && <Loader2 className="w-3 h-3 animate-spin" />}
                {tags.status === "idle" ? "Suggest from my posts" : "Refresh"}
              </button>
            </div>
            {tags.status === "done" && tags.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tags.tags.map((t) => (
                  <button
                    key={t.tag}
                    onClick={() => addTagToCaption(t.tag)}
                    title={`${t.posts} posts, ${t.lift.toFixed(1)}× this account's average interactions`}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950 text-slate-600 dark:text-slate-300 hover:text-indigo-600 border border-slate-200/60 dark:border-slate-700 cursor-pointer transition-all"
                  >
                    + {t.tag} <span className="text-slate-400 font-semibold">{t.lift.toFixed(1)}×</span>
                  </button>
                ))}
              </div>
            )}
            {tags.status === "done" && tags.tags.length === 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                No hashtag beats this account&apos;s average yet (each needs at least two posts). Nothing is suggested rather than guessing.
              </p>
            )}
            {tags.status === "error" && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">Couldn&apos;t load this account&apos;s posts: {tags.error}</p>
            )}
          </div>

          {/* Character Counter & Hashtag count */}
          <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                {extractHashtags(caption).length} hashtags
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    progressPercent > 90 ? "bg-rose-500" : progressPercent > 70 ? "bg-amber-500" : "bg-indigo-600"
                  }`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <span className="font-mono text-[11px] font-bold text-slate-400">
                {caption.length} / {charLimit}
              </span>
            </div>
          </div>
        </div>

        {/* Media Upload Box */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Media — 1 photo, 1 video (Reel), or 2–{MAX_CAROUSEL_ITEMS} items (carousel)
            </label>
            <button
              onClick={() => setShowUrlModal(!showUrlModal)}
              className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Globe className="w-3 h-3" />
              <span>{showUrlModal ? "Cancel" : "Attach via URL"}</span>
            </button>
          </div>

          {showUrlModal && (
            <div className="flex items-center gap-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 animate-fade-in">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste direct image or video URL (https://...)"
                className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 outline-none"
              />
              <label className="flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 cursor-pointer select-none" title="Tick if the link is a video without a .mp4/.mov ending">
                <input type="checkbox" checked={urlIsVideo} onChange={(e) => setUrlIsVideo(e.target.checked)} />
                Video
              </label>
              <button
                onClick={handleApplyUrl}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer transition-all"
              >
                Apply
              </button>
            </div>
          )}

          {mediaPreview ? (
            <div className="relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-slate-800 group">
              {isVideo ? (
                <video
                  src={mediaPreview}
                  controls
                  className="w-full h-56 object-contain bg-black"
                />
              ) : (
                <img
                  src={mediaPreview}
                  alt="Post media preview"
                  referrerPolicy="no-referrer"
                  crossOrigin="anonymous"
                  onError={() => setImageError(true)}
                  className={`w-full h-56 object-cover transition-opacity duration-300 ${
                    imageError ? "opacity-30" : "opacity-100"
                  }`}
                />
              )}

              {imageError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-slate-900/80 text-white">
                  <AlertCircle className="w-8 h-8 text-amber-400 mb-2" />
                  <p className="text-xs font-bold text-slate-200">Media preview couldn't load</p>
                  <p className="text-[10px] text-slate-400 mt-1 max-w-xs">
                    The external host may restrict hotlinking. The URL is still saved.
                  </p>
                </div>
              )}

              {/* Badges & Actions */}
              <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-md text-[10px] font-black text-white uppercase tracking-wider flex items-center gap-1.5">
                {mediaKind === "carousel"
                  ? `Carousel · ${mediaItems.length} items`
                  : isVideo ? "Reel (video)" : "Photo"}
                {uploading && <Loader2 className="w-3 h-3 animate-spin" />}
              </div>

              <div className="absolute top-3 right-3 flex items-center gap-1.5">
                <button
                  onClick={clearMedia}
                  title="Remove all media"
                  aria-label="Remove all media"
                  className="w-8 h-8 rounded-full bg-rose-600/90 backdrop-blur-md text-white flex items-center justify-center hover:bg-rose-700 cursor-pointer transition-all"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <label className="flex flex-col items-center justify-center h-36 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-indigo-400 hover:bg-indigo-50/20 dark:hover:bg-indigo-950/20 transition-all cursor-pointer group">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400 mb-2 group-hover:scale-110 transition-transform">
                <ImageIcon className="w-5 h-5" />
              </div>
              <span className="text-xs text-slate-700 dark:text-slate-200 font-bold">
                Click or drag &amp; drop media asset
              </span>
              <span className="text-[10px] text-slate-400 mt-0.5">
                JPG, PNG, WebP up to 8 MB • MP4, MOV up to 100 MB • pick several for a carousel
              </span>
              <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple onChange={handleMediaUpload} className="hidden" />
            </label>
          )}

          {mediaItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {mediaItems.map((item, index) => (
                <div key={item.id} className="relative w-14 h-14 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-900">
                  {item.isVideo ? (
                    <video src={item.preview} muted playsInline className="w-full h-full object-cover" />
                  ) : (
                    <img src={item.preview} alt={`Item ${index + 1}`} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  )}
                  <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/70 text-[8px] font-black text-white">
                    {index + 1}{item.isVideo ? " ▶" : ""}
                  </span>
                  {item.uploading ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                      <Loader2 className="w-4 h-4 text-white animate-spin" />
                    </div>
                  ) : (
                    <button
                      onClick={() => removeMediaItem(item.id)}
                      aria-label={`Remove item ${index + 1}`}
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-rose-600 cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              ))}
              {mediaItems.length < MAX_CAROUSEL_ITEMS && (
                <label
                  title="Add photos or videos — two or more make a carousel"
                  className="w-14 h-14 rounded-xl border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-indigo-400 flex flex-col items-center justify-center text-slate-400 hover:text-indigo-500 cursor-pointer transition-all"
                >
                  <Upload className="w-4 h-4" />
                  <span className="text-[8px] font-black mt-0.5">ADD</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple onChange={handleMediaUpload} className="hidden" />
                </label>
              )}
            </div>
          )}

          {mediaKind === "video" && selectedPlatforms.includes("instagram") && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Videos publish to Instagram as Reels. Processing can take a few minutes after you press Publish.
            </p>
          )}
          {carouselHasVideo && selectedPlatforms.includes("facebook") && (
            <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              Facebook multi-photo posts accept images only — remove the video or untick Facebook.
            </p>
          )}
        </div>

        {/* Schedule & Timing Toggle */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-black text-slate-800 dark:text-slate-100">Schedule Post</h4>
              <p className="text-[11px] text-slate-400 font-medium">
                Set a future broadcast date and time for automatic dispatch.
              </p>
            </div>
            <button
              onClick={() => setScheduling(!scheduling)}
              className={`relative w-12 h-6 rounded-full transition-all cursor-pointer ${
                scheduling ? "bg-indigo-600" : "bg-slate-200 dark:bg-slate-700"
              }`}
            >
              <div
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-all ${
                  scheduling ? "left-[26px]" : "left-0.5"
                }`}
              />
            </button>
          </div>

          {scheduling && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                  Publish Date
                </label>
                <input
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  min={new Date().toISOString().split("T")[0]}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                  Publish Time
                </label>
                <input
                  type="time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Publish / Schedule Button */}
        <button
          onClick={handlePublish}
          disabled={publishing || !caption.trim() || selectedPlatforms.length === 0}
          className="w-full flex items-center justify-center gap-2 py-4 px-6 rounded-2xl bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-extrabold text-xs uppercase tracking-wider shadow-lg shadow-indigo-200 dark:shadow-none hover:opacity-95 transition-all disabled:opacity-50 cursor-pointer"
        >
          {publishing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : scheduling ? (
            <Clock className="w-4 h-4" />
          ) : (
            <Send className="w-4 h-4" />
          )}
          <span>
            {publishing
              ? "Dispatching..."
              : scheduling
              ? `Schedule Post for ${scheduledDate}`
              : `Publish to ${selectedPlatforms.join(" & ")}`}
          </span>
        </button>
      </div>

      {/* Right Column: Real-Time Phone Mockup Preview */}
      <div className="lg:col-span-5 space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-sm sticky top-6">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <h4 className="text-xs font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider">
                Live Feed Preview
              </h4>
            </div>
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                onClick={() => setPreviewPlatform("instagram")}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                  previewPlatform === "instagram"
                    ? "bg-white dark:bg-slate-700 text-pink-600 font-extrabold shadow-sm"
                    : "text-slate-400 hover:text-slate-600"
                }`}
              >
                IG
              </button>
              <button
                onClick={() => setPreviewPlatform("facebook")}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                  previewPlatform === "facebook"
                    ? "bg-white dark:bg-slate-700 text-blue-600 font-extrabold shadow-sm"
                    : "text-slate-400 hover:text-slate-600"
                }`}
              >
                FB
              </button>
            </div>
          </div>

          {/* Social Phone Frame */}
          <div className="max-w-[320px] mx-auto rounded-[2.5rem] bg-white dark:bg-slate-950 border-4 border-slate-900 shadow-2xl p-4 overflow-hidden">
            {/* Phone Notch */}
            <div className="w-20 h-3.5 bg-slate-900 rounded-full mx-auto mb-3" />

            {previewPlatform === "facebook" ? (
              /* Facebook Feed Layout */
              <div className="space-y-2.5 animate-fade-in">
                {/* FB Header */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-[#1877F2] text-white flex items-center justify-center font-black text-xs shadow-sm">
                      f
                    </div>
                    <div>
                      <div className="flex items-center gap-1">
                        <p className="text-[11px] font-bold text-slate-900 dark:text-white leading-tight">
                          {activeAccount.name}
                        </p>
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-500 text-[7px] text-white flex items-center justify-center font-bold">✓</span>
                      </div>
                      <div className="flex items-center gap-1 text-[9px] text-slate-400 font-medium">
                        <span>Just now</span>
                        <span>•</span>
                        <Globe className="w-2.5 h-2.5 text-slate-400" />
                      </div>
                    </div>
                  </div>
                  <MoreHorizontal className="w-4 h-4 text-slate-400" />
                </div>

                {/* FB Caption (Above Media) */}
                <div className="text-[11px] text-slate-800 dark:text-slate-200 font-normal leading-relaxed max-h-24 overflow-y-auto custom-scroll whitespace-pre-wrap">
                  {caption ? caption : "Your Facebook post copy will appear here in real-time..."}
                </div>

                {/* FB Media Area */}
                <div className="w-full h-36 rounded-lg bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-slate-800 dark:to-slate-900 flex items-center justify-center overflow-hidden border border-slate-200/80 dark:border-slate-800 relative">
                  {mediaPreview && !imageError ? (
                    isVideo ? (
                      <video src={mediaPreview} autoPlay muted loop playsInline className="w-full h-full object-cover" />
                    ) : (
                      <img
                        src={mediaPreview}
                        alt="Facebook Post Media"
                        referrerPolicy="no-referrer"
                        crossOrigin="anonymous"
                        onError={() => setImageError(true)}
                        className="w-full h-full object-cover"
                      />
                    )
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-slate-400">
                      <ImageIcon className="w-6 h-6 text-blue-500" />
                      <span className="text-[9px] font-bold text-slate-500">
                        Facebook Media Attachment
                      </span>
                    </div>
                  )}
                </div>

                {/* FB Reactions bar */}
                <div className="flex items-center justify-between text-[9px] text-slate-400 py-1 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-1">
                    <span className="w-3.5 h-3.5 rounded-full bg-blue-500 text-white flex items-center justify-center text-[7px]">👍</span>
                    <span className="w-3.5 h-3.5 rounded-full bg-rose-500 text-white flex items-center justify-center text-[7px]">❤️</span>
                    <span className="font-bold text-slate-600 dark:text-slate-300 ml-0.5">48</span>
                  </div>
                  <div className="flex items-center gap-2 font-medium">
                    <span>12 comments</span>
                    <span>•</span>
                    <span>4 shares</span>
                  </div>
                </div>

                {/* FB Action Buttons */}
                <div className="grid grid-cols-3 gap-1 pt-0.5">
                  <button className="flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
                    <ThumbsUp className="w-3 h-3 text-slate-500" />
                    <span>Like</span>
                  </button>
                  <button className="flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
                    <MessageSquare className="w-3 h-3 text-slate-500" />
                    <span>Comment</span>
                  </button>
                  <button className="flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
                    <Share2 className="w-3 h-3 text-slate-500" />
                    <span>Share</span>
                  </button>
                </div>
              </div>
            ) : (
              /* Instagram Feed Layout */
              <div className="space-y-3 animate-fade-in">
                {/* Profile Header */}
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 p-[1.5px]">
                    <div className={`w-full h-full rounded-full bg-white dark:bg-slate-900 flex items-center justify-center font-black text-[10px] ${activeAccount.ui.brandSuffix}`}>
                      {activeAccount.logo}
                    </div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[11px] font-bold text-slate-900 dark:text-white leading-none">
                      {activeAccount.defaultUsername}
                    </p>
                  </div>
                </div>

                {/* Media Area in Preview */}
                <div className="w-full h-44 rounded-xl bg-gradient-to-br from-slate-100 to-indigo-50 dark:from-slate-800 dark:to-slate-900 flex items-center justify-center overflow-hidden border border-slate-100 dark:border-slate-800 relative">
                  {mediaPreview && !imageError ? (
                    isVideo ? (
                      <video src={mediaPreview} autoPlay muted loop playsInline className="w-full h-full object-cover" />
                    ) : (
                      <img
                        src={mediaPreview}
                        alt="Instagram Reel Preview"
                        referrerPolicy="no-referrer"
                        crossOrigin="anonymous"
                        onError={() => setImageError(true)}
                        className="w-full h-full object-cover"
                      />
                    )
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <Flame className="w-8 h-8 text-amber-500" />
                      <span className="text-[10px] font-bold text-slate-500">
                        High-Converting Reel Preview
                      </span>
                    </div>
                  )}
                </div>

                {/* Engagement Icons */}
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 pt-1">
                  <div className="flex items-center gap-3">
                    <Heart className="w-4 h-4 text-rose-500 fill-rose-500" />
                    <MessageCircle className="w-4 h-4" />
                    <Share2 className="w-4 h-4" />
                  </div>
                  <Bookmark className="w-4 h-4" />
                </div>

                {/* Caption in Preview */}
                <div className="text-[11px] text-slate-800 dark:text-slate-200 font-medium leading-relaxed max-h-36 overflow-y-auto custom-scroll pr-1">
                  <span className="font-bold mr-1.5 text-slate-900 dark:text-white">{activeAccount.defaultUsername}</span>
                  {caption ? caption : "Your live post caption will appear here in real-time..."}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
