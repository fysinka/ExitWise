const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const { pathToFileURL } = require('url');
const { version } = require('./package.json');

const indexPath = path.join(__dirname, 'src', 'index.html');
const indexUrl = pathToFileURL(indexPath).href;
const selectedFiles = new Map();
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_PROJECT_BYTES = 16 * 1024 * 1024;


const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.dxf': 'application/octet-stream'
};

const externalExtensions = new Set([
  ...Object.keys(MIME), '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.odt', '.ods', '.odp', '.txt', '.csv', '.rtf'
]);

function handle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== indexUrl) {
      throw new Error('Недостъпен системен интерфейс.');
    }
    return handler(event, ...args);
  });
}

function localPath(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/][^:]*$/i.test(filePath))) {
    throw new Error('Необходим е абсолютен път до локален файл.');
  }
  return path.normalize(filePath);
}

async function grantFile(filePath) {
  const local = localPath(filePath);
  const resolved = localPath(await fs.realpath(local));
  selectedFiles.set(local, resolved);
  return resolved;
}

async function approveFile(event, filePath, extensions, title) {
  const local = localPath(filePath);
  const extension = path.extname(local).toLowerCase();
  if (!extensions.has(extension)) throw new Error('Неподдържан тип файл.');
  if (!selectedFiles.has(local)) {
    const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
      type: 'question', buttons: ['Отказ', 'Разреши'], defaultId: 0, cancelId: 0,
      message: title, detail: local
    });
    if (response !== 1) throw new Error('Достъпът до файла е отказан.');
    await grantFile(local);
  }
  const resolved = localPath(await fs.realpath(local));
  if (resolved !== selectedFiles.get(local) || path.extname(resolved).toLowerCase() !== extension) {
    throw new Error('Пътят или типът на избрания файл е променен.');
  }
  return resolved;
}

async function readBounded(filePath, limit) {
  const file = await fs.open(filePath, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Файлът е прекалено голям или недостъпен.');
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('Размерът на файла се промени при четене.');
    return buffer.subarray(0, offset);
  } finally {
    await file.close();
  }
}

async function writeAtomic(filePath, contents) {
  const tempPath = path.join(path.dirname(filePath), '.' + randomUUID() + '.tmp');
  const file = await fs.open(tempPath, 'wx');
  try {
    try {
      await file.writeFile(contents);
    } finally {
      await file.close();
    }
    await fs.rename(tempPath, filePath);
  } finally {
    await fs.rm(tempPath, { force: true });
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1480, height: 960, minWidth: 1120, minHeight: 720,
    backgroundColor: '#0b1220', title: 'ExitWise ' + version,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, plugins: true }
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(indexPath);
}

handle('project:save', async (_event, project) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Запази проект', defaultPath: 'evacuation-project.evac.json',
    filters: [{ name: 'Проект на ExitWise', extensions: ['json', 'evac'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  const contents = JSON.stringify(project, null, 2);
  if (!contents || Buffer.byteLength(contents) > MAX_PROJECT_BYTES) throw new Error('Проектът е прекалено голям.');
  await writeAtomic(filePath, contents);
  return { canceled: false, filePath };
});

handle('project:open', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Проект на ExitWise', extensions: ['json', 'evac'] }] });
  if (canceled || !filePaths[0]) return { canceled: true };
  const raw = (await readBounded(filePaths[0], MAX_PROJECT_BYTES)).toString('utf8').replace(/^\uFEFF/, '');
  const project = JSON.parse(raw);
  if (!project || project.format !== 'evacuation-simulator' || !Array.isArray(project.floors) || !project.floors.length) throw new Error('Невалиден файл на проект.');
  return { canceled: false, project, filePath: filePaths[0] };
});

handle('file:openExternal', async (event, filePath) => {
  const resolved = await approveFile(event, filePath, externalExtensions, 'Отваряне на прикачен файл');
  if (!(await fs.stat(resolved)).isFile()) return 'Пътят не сочи към файл.';
  return shell.openPath(resolved);
});

handle('file:pick', async () => {
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Прикачи файлове към проекта',
      properties: ['openFile', 'multiSelections']
    });
    if (canceled || !filePaths.length) return { canceled: true, files: [] };
    const files = [];
    for (const filePath of filePaths) {
      let size = 0;
      try {
        const stat = await fs.stat(await grantFile(filePath));
        size = stat.size;
      } catch (_) { /* keep 0 */ }
      files.push({
        path: filePath,
        name: path.basename(filePath),
        ext: path.extname(filePath).replace('.', '').toLowerCase(),
        size
      });
    }
    return { canceled: false, files };
  } catch (error) {
    return { canceled: true, files: [], error: error.message };
  }
});

const previewExtensions = new Set(Object.keys(MIME));

handle('file:read', async (event, filePath) => {
  try {
    const resolved = await approveFile(event, filePath, previewExtensions, 'Зареждане на прикачен файл');
    const buffer = await readBounded(resolved, MAX_FILE_BYTES);
    return {
      ok: true,
      name: path.basename(resolved),
      size: buffer.length,
      dataUrl: 'data:' + MIME[path.extname(resolved).toLowerCase()] + ';base64,' + buffer.toString('base64')
    };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

handle('file:stat', async (_event, filePath) => {
  try {
    const local = localPath(filePath);
    if (!selectedFiles.has(local)) return { exists: null };
    const resolved = localPath(await fs.realpath(local));
    if (resolved !== selectedFiles.get(local)) return { exists: false };
    const stat = await fs.stat(resolved);
    return { exists: stat.isFile(), size: stat.size };
  } catch (_) {
    return { exists: false };
  }
});

handle('file:saveBinary', async (_event, payload) => {
  try {
    const data = payload || {};
    const base64 = typeof data.base64 === 'string' ? data.base64 : '';
    if (base64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) throw new Error('Експортът е прекалено голям.');
    if (!base64) return { canceled: false, error: 'Няма данни за запис.' };
    const filters = Array.isArray(data.filters) && data.filters.length
      ? data.filters
      : [{ name: 'Всички файлове', extensions: ['*'] }];
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Запази файл',
      defaultPath: data.defaultName || 'export.bin',
      filters
    });
    if (canceled || !filePath) return { canceled: true };
    await writeAtomic(filePath, Buffer.from(base64, 'base64'));
    return { canceled: false, filePath };
  } catch (error) {
    return { canceled: false, error: error.message };
  }
});

handle('export:pdf', async (event, payload) => {
  try {
    const data = payload || {};
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { canceled: false, error: 'Прозорецът не е достъпен.' };
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      landscape: true,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    });
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Запази PDF отчет',
      defaultPath: data.defaultName || 'evacuation_report.pdf',
      filters: [{ name: 'PDF документ', extensions: ['pdf'] }]
    });
    if (canceled || !filePath) return { canceled: true };
    await writeAtomic(filePath, pdf);
    return { canceled: false, filePath };
  } catch (error) {
    return { canceled: false, error: error.message };
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
