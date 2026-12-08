import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fileOps = require('../dist-electron/main/fileOps.js');
const matcher = require('../dist-electron/main/organizeMatcher.js');
const pathPolicy = require('../dist-electron/main/pathPolicy.js');
const appClassifier = require('../dist-electron/main/appClassifier.js');

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'liquiddesk-test-'));
  try {
    const srcDir = path.join(tmpRoot, 'src');
    const dstDir = path.join(tmpRoot, 'dst');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(dstDir, { recursive: true });

    // 1. 测试新建文件夹与自动重名编号
    const folder1 = await fileOps.createUniqueFolder(dstDir, '临时材料');
    const folder2 = await fileOps.createUniqueFolder(dstDir, '临时材料');
    assert.equal(path.basename(folder1), '临时材料');
    assert.equal(path.basename(folder2), '临时材料 (1)');

    // 2. 测试新建文本文档与重名编号
    const note1 = await fileOps.createUniqueTextFile(dstDir, '便签');
    const note2 = await fileOps.createUniqueTextFile(dstDir, '便签');
    assert.equal(path.basename(note1), '便签.txt');
    assert.equal(path.basename(note2), '便签 (1).txt');

    // 3. 测试安全复制与安全移动（含冲突自动重命名）
    const sampleFile = path.join(srcDir, 'report.txt');
    fs.writeFileSync(sampleFile, 'liquid-glass-test', 'utf-8');
    const copied = await fileOps.safeCopyPath(sampleFile, dstDir);
    assert.equal(path.basename(copied), 'report.txt');
    assert.ok(fs.existsSync(sampleFile), 'source should still exist after copy');

    const moved = await fileOps.safeMovePath(sampleFile, dstDir);
    assert.equal(path.basename(moved), 'report (1).txt');
    assert.ok(!fs.existsSync(sampleFile), 'source should be gone after move');

    // 4. 测试重命名
    const renamed = await fileOps.safeRenameItem(moved, 'final-report.txt');
    assert.equal(path.basename(renamed), 'final-report.txt');

    // 5. 测试禁止移动文件夹到自身或子目录
    const nested = path.join(folder1, 'sub');
    fs.mkdirSync(nested, { recursive: true });
    await assert.rejects(() => fileOps.safeMovePath(folder1, nested));

    // 6. 测试自动整理规则匹配、临时下载文件过滤与删除盒子回退
    const boxes = [
      { id: 'b-short', title: '快捷' },
      { id: 'b-work', title: '工作' },
      { id: 'b-temp', title: '临时' }
    ];
    const rules = [
      { id: 'r1', name: '文档', enabled: true, matchType: 'extensions', extensions: ['.pdf', '.docx'], targetBoxId: 'b-work', mode: 'move' },
      { id: 'r2', name: '目录', enabled: true, matchType: 'folders', extensions: [], targetBoxId: 'b-short', mode: 'shortcut' },
      { id: 'r3', name: '兜底', enabled: true, matchType: 'fallback', extensions: [], targetBoxId: 'b-temp', mode: 'move' }
    ];

    assert.equal(matcher.isIgnoredForAutoOrganize('file.crdownload'), true);
    assert.equal(matcher.isIgnoredForAutoOrganize('temp.tmp'), true);
    assert.equal(matcher.isIgnoredForAutoOrganize('desktop.ini'), true);
    assert.equal(matcher.isIgnoredForAutoOrganize('合同.PDF'), false);

    const m1 = matcher.matchOrganizeRule('合同.PDF', false, rules, boxes);
    assert.equal(m1?.targetBox.id, 'b-work');
    const m2 = matcher.matchOrganizeRule('项目素材', true, rules, boxes);
    assert.equal(m2?.targetBox.id, 'b-short');
    const m3 = matcher.matchOrganizeRule('未知文件.xyz', false, rules, boxes);
    assert.equal(m3?.targetBox.id, 'b-temp');

    // 删除目标盒子后自动安全回退到第一个可用盒子
    const mFallback = matcher.matchOrganizeRule('合同.pdf', false, rules, [{ id: 'b-only', title: '唯一' }]);
    assert.equal(mFallback?.targetBox.id, 'b-only');

    assert.deepEqual(matcher.parseExtensionsInput('pdf, .PNG；jpg'), ['.pdf', '.png', '.jpg']);

    // 7. 测试 .appref-ms 快捷方式规则、期望文件名映射及盒子去重判定
    const appRules = [
      { id: 'r-app', name: '应用', enabled: true, matchType: 'extensions', extensions: ['.lnk', '.url', '.exe', '.appref-ms'], targetBoxId: 'b-short', mode: 'move' },
      ...rules
    ];
    const mApp = matcher.matchOrganizeRule('MyTool.appref-ms', false, appRules, boxes);
    assert.equal(mApp?.targetBox.id, 'b-short');
    assert.equal(matcher.computeExpectedBoxFileName('Chrome.lnk', 'shortcut'), 'Chrome.lnk');
    assert.equal(matcher.computeExpectedBoxFileName('MyTool.appref-ms', 'shortcut'), 'MyTool.appref-ms');
    assert.equal(matcher.computeExpectedBoxFileName('report.txt', 'shortcut'), 'report.lnk');

    const dedupBoxDir = path.join(tmpRoot, 'dedup-box');
    fs.mkdirSync(dedupBoxDir, { recursive: true });
    fs.writeFileSync(path.join(dedupBoxDir, 'Bandizip.lnk'), 'stub', 'utf-8');
    fs.writeFileSync(path.join(dedupBoxDir, 'notes.lnk'), 'stub', 'utf-8');
    const dedupCfg = { boxes: [{ folderPath: dedupBoxDir }] };
    assert.equal(matcher.isAlreadyInAnyBox(dedupCfg, 'Bandizip.lnk', 'shortcut'), true);
    assert.equal(matcher.isAlreadyInAnyBox(dedupCfg, 'NewApp.lnk', 'shortcut'), false);
    assert.equal(matcher.isAlreadyInAnyBox(dedupCfg, 'notes.txt', 'shortcut'), true);

    // 8. 测试按软件类型自动分类（含短词边界防护）
    assert.equal(appClassifier.classifyAppItem('微信', 'D:\\微信\\Weixin\\Weixin.exe').id, 'social');
    assert.equal(appClassifier.classifyAppItem('Google Chrome').id, 'browser_net');
    assert.equal(appClassifier.classifyAppItem('Clash Verge').id, 'browser_net');
    assert.equal(appClassifier.classifyAppItem('ToDesk').id, 'browser_net');
    assert.equal(appClassifier.classifyAppItem('iFonts字体助手').id, 'design');
    assert.equal(appClassifier.classifyAppItem('Cinema 4D').id, 'design');
    assert.equal(appClassifier.classifyAppItem('直播伴侣', 'D:\\webcast_mate\\直播伴侣 Launcher.exe').id, 'design');
    assert.equal(appClassifier.classifyAppItem('ZCode').id, 'ai_dev');
    assert.equal(appClassifier.classifyAppItem('DeepSeek Harness').id, 'ai_dev');
    assert.equal(appClassifier.classifyAppItem('作家助手').id, 'ai_dev');
    assert.equal(appClassifier.classifyAppItem('Steam').id, 'media_game');
    assert.equal(appClassifier.classifyAppItem('汽水音乐').id, 'media_game');
    assert.equal(appClassifier.classifyAppItem('WPS Office').id, 'office');
    assert.equal(appClassifier.classifyAppItem('Bandizip').id, 'system_util');
    assert.equal(appClassifier.classifyAppItem('NVIDIA App').id, 'system_util');
    assert.equal(appClassifier.classifyAppItem('Legion Zone').id, 'system_util');
    assert.equal(appClassifier.classifyAppItem('项目素材', undefined, true).id, 'folder');
    assert.equal(appClassifier.classifyAppItem('DigitalSearch').id, 'other');

    // 9. 测试快捷方式文件夹自动识别拆包判定
    const scFolderOnly = path.join(tmpRoot, 'sc-only');
    fs.mkdirSync(scFolderOnly, { recursive: true });
    fs.writeFileSync(path.join(scFolderOnly, 'AppA.lnk'), 'stub', 'utf-8');
    fs.writeFileSync(path.join(scFolderOnly, 'Game.url'), 'stub', 'utf-8');
    fs.writeFileSync(path.join(scFolderOnly, 'desktop.ini'), 'sys', 'utf-8');
    assert.equal(matcher.isShortcutOnlyFolder(scFolderOnly), true);

    const scFolderEmpty = path.join(tmpRoot, 'sc-empty');
    fs.mkdirSync(scFolderEmpty, { recursive: true });
    assert.equal(matcher.isShortcutOnlyFolder(scFolderEmpty), false);

    const scFolderMixed = path.join(tmpRoot, 'sc-mixed');
    fs.mkdirSync(scFolderMixed, { recursive: true });
    fs.writeFileSync(path.join(scFolderMixed, 'AppA.lnk'), 'stub', 'utf-8');
    fs.writeFileSync(path.join(scFolderMixed, 'notes.txt'), 'hi', 'utf-8');
    assert.equal(matcher.isShortcutOnlyFolder(scFolderMixed), false);

    const scFolderNested = path.join(tmpRoot, 'sc-nested');
    fs.mkdirSync(path.join(scFolderNested, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(scFolderNested, 'AppA.lnk'), 'stub', 'utf-8');
    assert.equal(matcher.isShortcutOnlyFolder(scFolderNested), false);

    // 10. 测试自定义路径无盘符限制 + 默认优先 D:\LiquidDeskData + 禁止选在软件安装目录内
    assert.equal(pathPolicy.isSystemDrivePath('C:\\Users\\test'), true);
    assert.equal(pathPolicy.isSystemDrivePath('c:/temp'), true);
    assert.equal(pathPolicy.isSystemDrivePath('E:\\LiquidDeskData'), false);
    assert.equal(pathPolicy.assertNonSystemDrivePath('C:\\MyDesk'), 'C:\\MyDesk');
    assert.equal(pathPolicy.assertNonSystemDrivePath('D:\\LiquidDeskData'), 'D:\\LiquidDeskData');
    assert.throws(() => pathPolicy.assertNonSystemDrivePath('D:\\LiquidDesk', 'D:\\LiquidDesk'));
    assert.throws(() => pathPolicy.assertNonSystemDrivePath('D:\\LiquidDesk\\工作文档', 'D:\\LiquidDesk'));
    assert.equal(pathPolicy.assertNonSystemDrivePath('D:\\LiquidDeskData', 'D:\\LiquidDesk'), 'D:\\LiquidDeskData');
    const defaultRoot = pathPolicy.getDefaultNonSystemRoot();
    if (fs.existsSync('D:\\')) {
      assert.equal(defaultRoot, 'D:\\LiquidDeskData');
    }

    console.log(JSON.stringify({ ok: true, testsPassed: 47, defaultRoot }));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
