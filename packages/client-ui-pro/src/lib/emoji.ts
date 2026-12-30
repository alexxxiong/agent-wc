export type SystemEmoji = {
  code: string;
  emoji: string;
  label: string;
};

/** 106 WeChat system smileys for both picker insertion and message rendering. */
export const WECHAT_EMOJIS: readonly SystemEmoji[] = [
  { code: "[微笑]", emoji: "🙂", label: "微笑" },
  { code: "[撇嘴]", emoji: "😬", label: "撇嘴" },
  { code: "[色]", emoji: "😍", label: "色" },
  { code: "[发呆]", emoji: "😶", label: "发呆" },
  { code: "[得意]", emoji: "😎", label: "得意" },
  { code: "[流泪]", emoji: "😢", label: "流泪" },
  { code: "[害羞]", emoji: "😊", label: "害羞" },
  { code: "[闭嘴]", emoji: "🤐", label: "闭嘴" },
  { code: "[睡]", emoji: "😴", label: "睡" },
  { code: "[大哭]", emoji: "😭", label: "大哭" },
  { code: "[尴尬]", emoji: "😅", label: "尴尬" },
  { code: "[发怒]", emoji: "😡", label: "发怒" },
  { code: "[调皮]", emoji: "😛", label: "调皮" },
  { code: "[呲牙]", emoji: "😁", label: "呲牙" },
  { code: "[惊讶]", emoji: "😮", label: "惊讶" },
  { code: "[难过]", emoji: "🙁", label: "难过" },
  { code: "[囧]", emoji: "😳", label: "囧" },
  { code: "[抓狂]", emoji: "😱", label: "抓狂" },
  { code: "[吐]", emoji: "🤮", label: "吐" },
  { code: "[偷笑]", emoji: "🤭", label: "偷笑" },
  { code: "[愉快]", emoji: "😃", label: "愉快" },
  { code: "[白眼]", emoji: "🙄", label: "白眼" },
  { code: "[傲慢]", emoji: "😤", label: "傲慢" },
  { code: "[困]", emoji: "🥱", label: "困" },
  { code: "[惊恐]", emoji: "😨", label: "惊恐" },
  { code: "[流汗]", emoji: "😓", label: "流汗" },
  { code: "[憨笑]", emoji: "😄", label: "憨笑" },
  { code: "[悠闲]", emoji: "😌", label: "悠闲" },
  { code: "[奋斗]", emoji: "💪", label: "奋斗" },
  { code: "[咒骂]", emoji: "🤬", label: "咒骂" },
  { code: "[疑问]", emoji: "🤔", label: "疑问" },
  { code: "[嘘]", emoji: "🤫", label: "嘘" },
  { code: "[晕]", emoji: "😵", label: "晕" },
  { code: "[衰]", emoji: "😣", label: "衰" },
  { code: "[骷髅]", emoji: "💀", label: "骷髅" },
  { code: "[敲打]", emoji: "🤕", label: "敲打" },
  { code: "[再见]", emoji: "👋", label: "再见" },
  { code: "[擦汗]", emoji: "😰", label: "擦汗" },
  { code: "[抠鼻]", emoji: "👃", label: "抠鼻" },
  { code: "[鼓掌]", emoji: "👏", label: "鼓掌" },
  { code: "[坏笑]", emoji: "😈", label: "坏笑" },
  { code: "[右哼哼]", emoji: "😒", label: "右哼哼" },
  { code: "[鄙视]", emoji: "🙄", label: "鄙视" },
  { code: "[委屈]", emoji: "🥺", label: "委屈" },
  { code: "[快哭了]", emoji: "🥹", label: "快哭了" },
  { code: "[阴险]", emoji: "😏", label: "阴险" },
  { code: "[亲亲]", emoji: "😘", label: "亲亲" },
  { code: "[可怜]", emoji: "🥹", label: "可怜" },
  { code: "[笑脸]", emoji: "😄", label: "笑脸" },
  { code: "[生病]", emoji: "😷", label: "生病" },
  { code: "[脸红]", emoji: "😳", label: "脸红" },
  { code: "[破涕为笑]", emoji: "😂", label: "破涕为笑" },
  { code: "[恐惧]", emoji: "😱", label: "恐惧" },
  { code: "[失望]", emoji: "😞", label: "失望" },
  { code: "[无语]", emoji: "😐", label: "无语" },
  { code: "[嘿哈]", emoji: "😆", label: "嘿哈" },
  { code: "[捂脸]", emoji: "🤦", label: "捂脸" },
  { code: "[奸笑]", emoji: "😏", label: "奸笑" },
  { code: "[机智]", emoji: "🤓", label: "机智" },
  { code: "[皱眉]", emoji: "😟", label: "皱眉" },
  { code: "[耶]", emoji: "✌️", label: "耶" },
  { code: "[吃瓜]", emoji: "🍿", label: "吃瓜" },
  { code: "[加油]", emoji: "💪", label: "加油" },
  { code: "[汗]", emoji: "😅", label: "汗" },
  { code: "[天啊]", emoji: "😲", label: "天啊" },
  { code: "[Emm]", emoji: "🤔", label: "Emm" },
  { code: "[社会社会]", emoji: "🙏", label: "社会社会" },
  { code: "[旺柴]", emoji: "🐶", label: "旺柴" },
  { code: "[好的]", emoji: "👌", label: "好的" },
  { code: "[打脸]", emoji: "🤦", label: "打脸" },
  { code: "[哇]", emoji: "🤩", label: "哇" },
  { code: "[翻白眼]", emoji: "🙄", label: "翻白眼" },
  { code: "[666]", emoji: "🤙", label: "666" },
  { code: "[让我看看]", emoji: "👀", label: "让我看看" },
  { code: "[叹气]", emoji: "😮‍💨", label: "叹气" },
  { code: "[苦涩]", emoji: "😕", label: "苦涩" },
  { code: "[裂开]", emoji: "🤯", label: "裂开" },
  { code: "[嘴唇]", emoji: "💋", label: "嘴唇" },
  { code: "[爱心]", emoji: "❤️", label: "爱心" },
  { code: "[心碎]", emoji: "💔", label: "心碎" },
  { code: "[拥抱]", emoji: "🤗", label: "拥抱" },
  { code: "[强]", emoji: "👍", label: "强" },
  { code: "[弱]", emoji: "👎", label: "弱" },
  { code: "[握手]", emoji: "🤝", label: "握手" },
  { code: "[胜利]", emoji: "✌️", label: "胜利" },
  { code: "[抱拳]", emoji: "🙏", label: "抱拳" },
  { code: "[勾引]", emoji: "🤙", label: "勾引" },
  { code: "[拳头]", emoji: "👊", label: "拳头" },
  { code: "[OK]", emoji: "👌", label: "OK" },
  { code: "[合十]", emoji: "🙏", label: "合十" },
  { code: "[啤酒]", emoji: "🍺", label: "啤酒" },
  { code: "[咖啡]", emoji: "☕", label: "咖啡" },
  { code: "[蛋糕]", emoji: "🎂", label: "蛋糕" },
  { code: "[玫瑰]", emoji: "🌹", label: "玫瑰" },
  { code: "[凋谢]", emoji: "🥀", label: "凋谢" },
  { code: "[菜刀]", emoji: "🔪", label: "菜刀" },
  { code: "[炸弹]", emoji: "💣", label: "炸弹" },
  { code: "[便便]", emoji: "💩", label: "便便" },
  { code: "[月亮]", emoji: "🌙", label: "月亮" },
  { code: "[太阳]", emoji: "☀️", label: "太阳" },
  { code: "[庆祝]", emoji: "🎉", label: "庆祝" },
  { code: "[礼物]", emoji: "🎁", label: "礼物" },
  { code: "[红包]", emoji: "🧧", label: "红包" },
  { code: "[發]", emoji: "🀄", label: "發" },
  { code: "[烟花]", emoji: "🎆", label: "烟花" },
  { code: "[爆竹]", emoji: "🧨", label: "爆竹" },
];

const EXTRA_ALIASES: Record<string, string> = {
  "[Smile]": "🙂",
  "/::)": "🙂",
  "[Grimace]": "😬",
  "[Drool]": "😍",
  "[Scowl]": "😶",
  "[CoolGuy]": "😎",
  "[Sob]": "😢",
  "[Shy]": "😊",
  "[Silent]": "🤐",
  "[Sleep]": "😴",
  "[Cry]": "😭",
  "[Awkward]": "😅",
  "[Angry]": "😡",
  "[Tongue]": "😛",
  "[Grin]": "😁",
  "[Surprise]": "😮",
  "[Frown]": "🙁",
  "[Blush]": "😳",
  "[Scream]": "😱",
  "[Puke]": "🤮",
  "[Chuckle]": "🤭",
  "[Joyful]": "😃",
  "[Slight]": "🙄",
  "[Drowsy]": "🥱",
  "[Panic]": "😨",
  "[Sweat]": "😓",
  "[Laugh]": "😄",
  "[Commando]": "😌",
  "[Determined]": "💪",
  "[Scold]": "🤬",
  "[Shhh]": "🤫",
  "[Dizzy]": "😵",
  "[Tormented]": "😣",
  "[Toasted]": "🤕",
  "[Wave]": "👋",
  "[Clap]": "👏",
  "[Trick]": "😈",
  "[Sly]": "😏",
  "[Kiss]": "😘",
  "[Sick]": "😷",
  "[Hug]": "🤗",
  "[Shake]": "🤝",
  "[Salute]": "🙏",
  "[Fist]": "👊",
  "[Heart]": "❤️",
  "[BrokenHeart]": "💔",
  "[Rose]": "🌹",
  "[Beer]": "🍺",
  "[Coffee]": "☕",
  "[Cake]": "🎂",
  "[Gift]": "🎁",
  "[Sun]": "☀️",
  "[Moon]": "🌙",
  "[Bomb]": "💣",
  "[Party]": "🎉",
  "[Happy]": "😄",
  "[Lol]": "😂",
  "[Facepalm]": "🤦",
  "[Smirk]": "😏",
  "[Hey]": "😆",
  "[Doge]": "🐶",
  "[Wow]": "🤩",
  "[Packet]": "🧧",
  "[Broken]": "🤯",
  "[LetMeSee]": "👀",
  "[Onlooker]": "🍿",
  "[Fireworks]": "🎆",
  "[Firecracker]": "🧨",
};

const EMOJI_LOOKUP = new Map<string, string>();
for (const item of WECHAT_EMOJIS) {
  EMOJI_LOOKUP.set(item.code, item.emoji);
}
for (const [k, v] of Object.entries(EXTRA_ALIASES)) {
  if (!EMOJI_LOOKUP.has(k)) EMOJI_LOOKUP.set(k, v);
}

const TOKEN_RE = /(\[[^[\]\s]{1,18}\]|\/::[)~$B@POD(QTL>S*!|]|\/:,@[PDofx])/g;

export function formatEmojiString(text: string): string {
  if (!text) return "";
  return text.replace(TOKEN_RE, (token) => EMOJI_LOOKUP.get(token) ?? token);
}

export type TextSegment = { kind: "text"; value: string } | { kind: "emoji"; value: string; code: string };

export function parseEmojiSegments(text: string): TextSegment[] {
  if (!text) return [];
  const out: TextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN_RE)) {
    const idx = match.index ?? 0;
    const token = match[0];
    const mapped = EMOJI_LOOKUP.get(token);
    if (!mapped) continue;
    if (idx > last) {
      out.push({ kind: "text", value: text.slice(last, idx) });
    }
    out.push({ kind: "emoji", value: mapped, code: token });
    last = idx + token.length;
  }
  if (last < text.length) {
    out.push({ kind: "text", value: text.slice(last) });
  }
  return out;
}
