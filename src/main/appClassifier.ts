import path from 'node:path';

export type AppCategoryId =
  | 'social'
  | 'design'
  | 'ai_dev'
  | 'browser_net'
  | 'media_game'
  | 'office'
  | 'system_util'
  | 'folder'
  | 'other';

export interface AppCategoryMeta {
  id: AppCategoryId;
  label: string;
  order: number;
  color: string;
}

export const APP_CATEGORIES: Record<AppCategoryId, AppCategoryMeta> = {
  social: { id: 'social', label: '社交与通讯', order: 1, color: '#10B981' },
  design: { id: 'design', label: '3D 与创作设计', order: 2, color: '#0EA5E9' },
  ai_dev: { id: 'ai_dev', label: 'AI 与开发工具', order: 3, color: '#6366F1' },
  browser_net: { id: 'browser_net', label: '浏览器与网络', order: 4, color: '#06B6D4' },
  media_game: { id: 'media_game', label: '影音与游戏娱乐', order: 5, color: '#F59E0B' },
  office: { id: 'office', label: '办公与效率', order: 6, color: '#14B8A6' },
  system_util: { id: 'system_util', label: '系统与实用工具', order: 7, color: '#64748B' },
  folder: { id: 'folder', label: '文件夹', order: 8, color: '#38BDF8' },
  other: { id: 'other', label: '其他应用', order: 9, color: '#94A3B8' }
};

// 需要整词边界匹配的短英文/数字关键词，防止误伤如 DigitalSearch 中的 git/arc
const BOUNDARY_TOKENS = new Set([
  'qq',
  'yy',
  'git',
  'obs',
  '7z',
  'cad',
  'arc',
  'vlc',
  'mpv',
  'idm',
  'wsl',
  'tim',
  'caj',
  'ea',
  'ai'
]);

const CATEGORY_KEYWORDS: Array<{ id: Exclude<AppCategoryId, 'folder' | 'other'>; tokens: string[] }> = [
  {
    id: 'social',
    tokens: [
      '微信',
      'weixin',
      'wechat',
      'qq',
      'tim',
      '腾讯会议',
      'wemeet',
      '钉钉',
      'dingtalk',
      '飞书',
      'feishu',
      'lark',
      '企业微信',
      'wxwork',
      'telegram',
      'discord',
      'slack',
      'zoom',
      'teams',
      'skype',
      'whatsapp',
      'line',
      'kook',
      'yy'
    ]
  },
  {
    id: 'design',
    tokens: [
      'blender',
      'cinema 4d',
      'c4d',
      'maxon',
      'rizomuv',
      'houdini',
      'maya',
      '3ds max',
      'zbrush',
      'substance',
      'marvelous',
      'keyshot',
      'octane',
      'redshift',
      'lightc',
      '渲染',
      'photoshop',
      'illustrator',
      'after effects',
      'premiere',
      'indesign',
      'lightroom',
      'adobe',
      'figma',
      'sketch',
      'mastergo',
      'pixso',
      'canva',
      '剪映',
      'jianying',
      'capcut',
      'davinci',
      'obs',
      '直播伴侣',
      'webcast',
      'ifonts',
      '字体',
      '无限画布',
      '画布',
      'coreldraw',
      'autocad',
      'rhino',
      'sketchup',
      'unity',
      'unreal',
      'aseprite',
      'krita',
      'clip studio'
    ]
  },
  {
    id: 'ai_dev',
    tokens: [
      'antigravity',
      'deepseek',
      'gemini',
      'chatgpt',
      'claude',
      'kimi',
      '豆包',
      'doubao',
      '通义',
      '千问',
      '元宝',
      'coze',
      'dify',
      'ollama',
      'lm studio',
      'comfyui',
      'stable diffusion',
      'folia',
      'cursor',
      'windsurf',
      'zcode',
      'vs code',
      'vscode',
      'visual studio',
      'trae',
      'kiro',
      'idea',
      'pycharm',
      'webstorm',
      'goland',
      'clion',
      'rider',
      'android studio',
      'xcode',
      'github',
      'git',
      'postman',
      'apifox',
      'docker',
      'wsl',
      'powershell',
      'terminal',
      'warp',
      'tabby',
      'finalshell',
      'xshell',
      'navicat',
      'dbeaver',
      'sublime',
      'notepad++',
      'python',
      '作家助手',
      'yuewenedit'
    ]
  },
  {
    id: 'browser_net',
    tokens: [
      'chrome',
      'edge',
      'msedge',
      'firefox',
      'safari',
      'arc',
      'brave',
      'opera',
      'vivaldi',
      '360浏览器',
      '夸克',
      'quark',
      'clash',
      'v2ray',
      'v2航线',
      '番茄',
      'mihomo',
      'sing-box',
      'shadowsocks',
      'surge',
      'flclash',
      'nekoray',
      'todesk',
      'sunlogin',
      '向日葵',
      'uu远程',
      'rustdesk',
      'anydesk',
      'teamviewer',
      'parsec',
      'moonlight',
      'motrix',
      'idm',
      'aria2',
      'qbittorrent',
      '迅雷',
      'thunder',
      '百度网盘',
      'baidunetdisk',
      '阿里云盘',
      '夸克网盘',
      'onedrive',
      'dropbox',
      '115',
      'pikpak'
    ]
  },
  {
    id: 'media_game',
    tokens: [
      'steam',
      'epic',
      'ubisoft',
      'ea app',
      'battle.net',
      '战网',
      'wegame',
      'xbox',
      '小黑盒',
      'heybox',
      'uu加速器',
      '雷神',
      'biubiu',
      'wallpaper',
      '壁纸',
      '抖音',
      'douyin',
      'tiktok',
      'bilibili',
      '哔哩哔哩',
      '爱奇艺',
      'iqiyi',
      '腾讯视频',
      '优酷',
      '芒果',
      'youtube',
      'netflix',
      'spotify',
      '汽水音乐',
      '网易云',
      'cloudmusic',
      'qq音乐',
      '酷狗',
      '酷我',
      'apple music',
      'foobar',
      'potplayer',
      'vlc',
      'mpv',
      'iina',
      '深造播放器',
      '播放器',
      '原神',
      'genshin',
      '星穹铁道',
      '鸣潮',
      '英雄联盟',
      'valorant',
      '无畏契约',
      'minecraft',
      'roblox'
    ]
  },
  {
    id: 'office',
    tokens: [
      'wps',
      'office',
      'word',
      'excel',
      'powerpoint',
      'outlook',
      'onenote',
      'winword',
      'visio',
      'notion',
      'obsidian',
      'typora',
      'logseq',
      '语雀',
      'yuque',
      '印象笔记',
      'evernote',
      '幕布',
      'xmind',
      'mindmaster',
      'acrobat',
      'foxit',
      '福昕',
      'caj',
      'calibre',
      'ticktick',
      '滴答清单',
      'anki',
      '翻译',
      'deepl',
      '有道'
    ]
  },
  {
    id: 'system_util',
    tokens: [
      'bandizip',
      '7-zip',
      '7z',
      'winrar',
      'peazip',
      'nvidia',
      'geforce',
      'amd',
      'intel',
      'legion',
      'lenovo',
      '联想',
      'armoury',
      'omen',
      'razer',
      'logitech',
      'g hub',
      'mchose',
      '迈从',
      '驱动',
      'driver',
      'everything',
      'listary',
      'utools',
      'powertoys',
      'quicklook',
      'snipaste',
      'pixpin',
      'sharex',
      'greenshot',
      'bandicam',
      'geek',
      'ccleaner',
      'dism++',
      'wiztree',
      'spacesniffer',
      'hwinfo',
      'cpu-z',
      'gpu-z',
      'msi afterburner',
      'aida64',
      'rufus',
      'ventoy',
      '火绒',
      'huorong',
      '电脑管家',
      'vmware',
      'virtualbox',
      'bitwarden',
      '1password',
      'keepass',
      'ditto',
      'translucenttb'
    ]
  }
];

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesToken(haystack: string, token: string): boolean {
  const lowerToken = token.toLowerCase();
  if (BOUNDARY_TOKENS.has(lowerToken)) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(lowerToken)}(?:$|[^a-z0-9])`, 'i');
    return re.test(haystack);
  }
  return haystack.includes(lowerToken);
}

export function classifyAppItem(
  displayName: string,
  targetPath?: string,
  isDirectory?: boolean
): AppCategoryMeta {
  if (isDirectory) {
    return APP_CATEGORIES.folder;
  }

  const parts = [displayName || ''];
  if (targetPath) {
    const cleanTarget = targetPath.trim();
    if (cleanTarget) {
      parts.push(path.basename(cleanTarget));
      const parent = path.basename(path.dirname(cleanTarget));
      if (parent) parts.push(parent);
    }
  }

  const haystack = parts.join(' ').toLowerCase();

  for (const group of CATEGORY_KEYWORDS) {
    if (group.tokens.some((t) => matchesToken(haystack, t))) {
      return APP_CATEGORIES[group.id];
    }
  }

  return APP_CATEGORIES.other;
}
