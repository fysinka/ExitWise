const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'evac-desktop-'));
  app.setPath('userData', path.join(temp, 'profile'));
  let selected = [];
  let output = path.join(temp, 'audit.evac.json');
  let fileApproval = 0;
  dialog.showOpenDialog = async () => ({ canceled: !selected.length, filePaths: selected });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
  dialog.showMessageBox = async () => ({ response: fileApproval });
  const started = performance.now();
  require('../main');
  // The harness owns exit so asynchronous cleanup cannot mask an assertion.
  app.removeAllListeners('window-all-closed');
  app.on('window-all-closed', () => {});
  try {
    await app.whenReady();
    const [win] = BrowserWindow.getAllWindows();
    assert.ok(win);
    const web = win.webContents;
    const errors = [];
    web.on('did-fail-load', (_event, code, description) => {
      if (code !== -3) errors.push(description);
    });
    web.on('console-message', details => {
      if (details.level === 'error') errors.push(details.message);
    });
    if (web.isLoading()) await new Promise(resolve => web.once('did-finish-load', resolve));
    const startupMs = performance.now() - started;
    const evalJS = code => web.executeJavaScript(code);
    const switchView = view => evalJS(`document.querySelector('[data-view="${view}"]').click()`);
    const click = id => evalJS('document.getElementById(' + JSON.stringify(id) + ').click()');
    async function waitFor(code) {
      const deadline = performance.now() + 10000;
      while (performance.now() < deadline) {
        if (await evalJS(code)) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error('Timed out: ' + code);
    }
    await waitFor('typeof window.evacuationDesktop?.openProject === "function"');
    await waitFor('!document.getElementById("planStart").hidden');
    await click('openLibrary');
    await waitFor('document.getElementById("libraryDialog").open');
    await evalJS('document.getElementById("libraryDialog").close()');
    await click('startDrawingPlan');
    assert.ok(await evalJS('document.getElementById("planStart").hidden'));
    assert.equal(await evalJS('document.querySelector(".mini-tool[data-tool=room]").getAttribute("aria-pressed")'), 'true');
    await evalJS('document.querySelector(".mini-tool[data-tool=select]").click()');
    await click('toggleWorkPanel');
    assert.equal(await evalJS('document.getElementById("toggleWorkPanel").getAttribute("aria-expanded")'), 'false');
    assert.ok(await evalJS('!document.getElementById("planInspector").getClientRects().length'));
    await click('toggleWorkPanel');
    assert.ok(await evalJS('!!document.getElementById("planInspector").getClientRects().length'));
    const fixture = path.resolve(__dirname, '../examples/demo-plavno-razprostranenie.evac.json');
    selected = [fixture];
    const openStart = performance.now();
    await click('openProject');
    await waitFor('document.body.innerText.includes("demo-plavno-razprostranenie")');
    const openMs = performance.now() - openStart;
    await click('saveProject');
    await waitFor('document.body.innerText.includes("Проектът е запазен")');
    const stored = JSON.parse(await fs.readFile(output, 'utf8'));
    assert.equal(stored.format, 'evacuation-simulator');
    assert.equal(stored.floors.length, JSON.parse(await fs.readFile(fixture, 'utf8')).floors.length);
    await evalJS(`(() => {
      const rect = document.querySelector('#floor .object[data-type=room] rect');
      const point = new DOMPoint(+rect.getAttribute('x') + 15, +rect.getAttribute('y') + 15)
        .matrixTransform(rect.getScreenCTM());
      const event = { bubbles: true, pointerId: 1, clientX: point.x, clientY: point.y };
      rect.dispatchEvent(new PointerEvent('pointerdown', event));
      document.getElementById('floor').dispatchEvent(new PointerEvent('pointerup', event));
    })()`);
    assert.ok(await evalJS('!!document.querySelector("#planInspector .object-floor")'));
    await evalJS(`(() => {
      const name = document.querySelector('#planInspector #objectEditor input');
      name.focus();
      name.value = 'Редактирано помещение';
      name.dispatchEvent(new Event('input', { bubbles: true }));
      name.blur();
    })()`);
    assert.match(await evalJS('document.querySelector("#floor .object.selected .plan-name").textContent'), /Редактирано помещение/);
    await click('undo');
    await click('zoomOut');
    assert.equal(await evalJS('getComputedStyle(document.querySelector("#floor .object[data-type=room] .plan-secondary")).display'), 'none');
    assert.ok(await evalJS('document.querySelector("#floor .object[data-type=exit] .plan-name").getClientRects().length'));
    await click('zoomFit');
    const floorCount = () => evalJS('document.getElementById("floorSelect").options.length');
    assert.equal(await floorCount(), stored.floors.length);
    await click('addFloor');
    assert.equal(await floorCount(), stored.floors.length + 1);
    await click('renameFloor');
    await waitFor('document.getElementById("renameFloorDialog").open');
    await evalJS(`document.getElementById('floorNameInput').value = 'Одитен етаж';
      document.getElementById('renameFloorForm').requestSubmit();`);
    assert.match(await evalJS('document.getElementById("floorSelect").selectedOptions[0].textContent'), /Одитен етаж/);
    await evalJS(`(() => {
      const floor = document.getElementById('floorSelect');
      floor.value = '0';
      floor.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    assert.match(await evalJS('document.getElementById("floorTitle").textContent'), /Първи етаж/);
    await click('undo');
    await click('undo');
    assert.equal(await floorCount(), stored.floors.length);
    await click('redo');
    assert.equal(await floorCount(), stored.floors.length + 1);
    await click('undo');
    await evalJS("document.querySelector('.app-menu summary').click()");
    await click('openSettings');
    await waitFor('!!document.querySelector("dialog[open]")');
    await evalJS('document.querySelector("dialog[open]").close()');
    assert.equal(await evalJS('document.getElementById("simulationSound").getAttribute("aria-pressed")'), 'false');
    const zeroTime = await evalJS('document.getElementById("sTime").textContent');
    const boardSize = () => evalJS(`(() => {
      const { x, y, width, height } = document.getElementById('canvasWrap').getBoundingClientRect();
      return { x, y, width, height };
    })()`);
    const beforeRun = await boardSize();
    await evalJS(`{
      window.testBackground = { starts: 0, stops: 0, footsteps: 0, alarmPeak: 0 };
      for (const [method, counter] of [['start', 'starts'], ['stop', 'stops']]) {
        const original = AudioBufferSourceNode.prototype[method];
        AudioBufferSourceNode.prototype[method] = function (...args) {
          if (this.loop) {
            window.testBackground[counter]++;
            if (method === 'start') {
              const samples = this.buffer.getChannelData(0);
              const i = Math.round(this.buffer.sampleRate * 0.44);
              window.testBackground.alarmPeak = Math.max(...samples.slice(i, i + 512).map(Math.abs));
            }
          } else if (method === 'start') {
            window.testBackground.footsteps++;
          }
          return original.apply(this, args);
        };
      }
      void 0;
    }`);
    await click('simulationSound');
    await waitFor('document.getElementById("simulationSound").getAttribute("aria-pressed") === "true"');
    await click('run');
    await waitFor('!document.getElementById("stop").disabled');
    assert.deepEqual(await boardSize(), beforeRun);
    assert.equal(await evalJS('window.testBackground.starts'), 1);
    assert.ok(await evalJS('window.testBackground.alarmPeak > 0.45'));
    await waitFor('document.getElementById("emergencyAnnouncement").currentTime > 0');
    assert.ok(await evalJS('document.getElementById("emergencyAnnouncement").duration > 10'));
    assert.ok(await evalJS('!!document.querySelector(".has-replay .plan-replay #replayRange")'));
    await waitFor('document.getElementById("sTime").textContent !== ' + JSON.stringify(zeroTime));
    await click('pause');
    assert.equal(await evalJS('window.testBackground.stops'), 1);
    assert.ok(await evalJS('document.getElementById("emergencyAnnouncement").paused'));
    const pausedTime = await evalJS('document.getElementById("sTime").textContent');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(await evalJS('document.getElementById("sTime").textContent'), pausedTime);
    await click('pause');
    assert.equal(await evalJS('window.testBackground.starts'), 2);
    await waitFor('window.testBackground.footsteps > 0');
    await click('simulationSound');
    assert.equal(await evalJS('window.testBackground.stops'), 2);
    await click('stop');
    await waitFor('document.getElementById("stop").disabled');
    assert.equal(await evalJS('document.getElementById("sTime").textContent'), zeroTime);
    await click('run');
    await waitFor('document.getElementById("sTime").textContent !== ' + JSON.stringify(zeroTime));
    await click('stop');
    win.setSize(1120, 720);
    await click('openIso');
    await waitFor('document.getElementById("scene3dDialog").open');
    web.debugger.attach();
    try {
      const pressFullscreen = () => web.debugger.sendCommand('Runtime.evaluate', {
        expression: 'document.getElementById("scene3dFullscreen").click()',
        userGesture: true
      });
      await pressFullscreen();
      await waitFor('document.fullscreenElement?.id === "scene3dStage"');
      assert.match(await evalJS('document.getElementById("scene3dFullscreen").textContent'), /Изход/);
      await pressFullscreen();
      await waitFor('!document.fullscreenElement');
      assert.ok(await evalJS('document.getElementById("scene3dDialog").open'));
    } finally {
      web.debugger.detach();
    }
    await evalJS('document.getElementById("scene3dDialog").close()');
    await switchView('reports');
    await click('exportSvg');
    await waitFor('!!document.querySelector("dialog[open]")');
    output = path.join(temp, 'floor.svg');
    await click('exportRun');
    await waitFor('document.body.innerText.includes("Файлът е запазен")');
    assert.match(await fs.readFile(output, 'utf8'), /<svg[\s>]/);
    for (const [format, extension, signature] of [
      ['Png', 'png', '89504e47'],
      ['Pdf', 'pdf', '25504446']
    ]) {
      output = path.join(temp, 'floor.' + extension);
      await click('export' + format);
      await waitFor('document.getElementById("exportDialog").open');
      await click('exportRun');
      await waitFor('!document.getElementById("exportDialog").open');
      const deadline = performance.now() + 20000;
      let exported;
      while (!exported && performance.now() < deadline) {
        exported = await fs.readFile(output).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (!exported) await new Promise(resolve => setTimeout(resolve, 50));
      }
      if (!exported) {
        const diagnostics = await evalJS(`({
          toast: document.getElementById('toast').textContent,
          format: document.querySelector('input[name=exportFormat]:checked')?.value,
          reportImages: Array.from(document.querySelectorAll('#printReport img'), img => [img.complete, img.naturalWidth])
        })`);
        assert.fail(extension + ' export: ' + JSON.stringify(diagnostics));
      }
      assert.equal(exported.subarray(0, 4).toString('hex'), signature);
    }
    await switchView('project');
    const image = path.resolve(__dirname, '../examples/smart-import-demo-plan.png');
    const readImage = () => evalJS('evacuationDesktop.readFile(' + JSON.stringify(image) + ')');
    assert.deepEqual(await evalJS('evacuationDesktop.statFile(' + JSON.stringify(image) + ')'), { exists: null });
    assert.equal((await readImage()).ok, false);
    fileApproval = 1;
    assert.match((await readImage()).dataUrl, /^data:image\/png;base64,/);
    selected = [image];
    await click('attachFiles');
    await waitFor('document.getElementById("attachmentsList").innerText.includes("smart-import-demo-plan.png")');
    await evalJS('document.querySelectorAll("#attachmentsList .file-actions button")[1].click()');
    await waitFor('!!document.querySelector("svg image")');
    selected = [output];
    await click('attachFiles');
    await waitFor('document.getElementById("attachmentsList").innerText.includes("floor.pdf")');
    await evalJS('document.querySelectorAll("#attachmentsList .file-row")[1].querySelectorAll("button")[1].click()');
    await waitFor('!!document.querySelector("#pdfBackdrop embed")');
    await new Promise(resolve => setTimeout(resolve, 500));

    selected = [image];
    await click('openSmartImport');
    await waitFor('document.getElementById("smartImportDialog").open');
    await click('smartPick');
    await waitFor('document.getElementById("smartFileName").textContent.includes("smart-import-demo-plan.png")');
    await waitFor('!document.getElementById("smartApply").disabled');
    await evalJS(`{
      const confirm = window.confirm;
      window.confirm = () => true;
      try { document.getElementById('smartApply').click(); } finally { window.confirm = confirm; }
    }`);
    await waitFor('!document.getElementById("smartImportDialog").open');

    const invalid = path.join(temp, 'invalid.evac.json');
    await fs.writeFile(invalid, '{"format":"evacuation-simulator","floors":[]}');
    selected = [invalid];
    await assert.rejects(evalJS('evacuationDesktop.openProject().then(result => result.project || null)'), /Невалиден/);
    const beforeReload = await floorCount();
    await click('addFloor');
    await waitFor(`JSON.parse(localStorage.getItem('evacuation-simulator:autosave:v3'))
      ?.project.floors.length === ${beforeReload + 1}`);
    const theme = () => evalJS('document.documentElement.dataset.theme');
    const canvasBackground = () => evalJS('getComputedStyle(document.getElementById("canvasWrap")).backgroundColor');
    const workspaceColor = () => evalJS('getComputedStyle(document.getElementById("appMain")).color');
    assert.equal(await theme(), 'light');
    const lightText = await workspaceColor();
    const drawingColor = await canvasBackground();
    await click('themeToggle');
    assert.equal(await theme(), 'dark');
    assert.notEqual(await workspaceColor(), lightText);
    assert.equal(await canvasBackground(), drawingColor);
    const reloaded = new Promise(resolve => web.once('did-finish-load', resolve));
    web.reload();
    await reloaded;
    await waitFor('document.documentElement.dataset.theme === "dark"');
    assert.equal(await evalJS('document.getElementById("themeToggle").getAttribute("aria-pressed")'), 'true');
    await click('themeToggle');
    assert.equal(await theme(), 'light');
    assert.equal(await workspaceColor(), lightText);
    await waitFor('document.getElementById("floorSelect").options.length === ' + (beforeReload + 1));
    const visible = id => evalJS(`!!document.getElementById('${id}').getClientRects().length`);
    for (const [view, section] of [['scenarios', 'disasterScenarioSettings'],
      ['advanced', 'advancedBuildPanel'], ['reports', 'report'], ['project', 'floorSelect']]) {
      await switchView(view);
      assert.ok(await visible(section), section);
      assert.equal(await evalJS('document.querySelector("[aria-current=page]").dataset.view'), view);
    }
    await switchView('reports');
    assert.ok(await visible('exportSvg'));
    assert.equal(await visible('disasterScenarioSettings'), false);
    await switchView('scenarios');
    assert.equal(await visible('exportSvg'), false);
    await switchView('project');
    web.debugger.attach();
    for (const [width, height] of [[1440, 900], [800, 900], [390, 844]]) {
      await web.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: 1, mobile: false
      });
      await waitFor('innerWidth === ' + width);
      for (const view of ['scenarios', 'advanced', 'reports', 'project']) {
        await switchView(view);
        assert.ok(await evalJS('document.documentElement.scrollWidth <= innerWidth'), view + ' at ' + width);
        assert.ok(await visible('floor'));
        assert.ok(await evalJS(`(() => {
          const toolbar = document.getElementById('miniToolbar');
          return toolbar.clientHeight >= toolbar.querySelector('button').offsetHeight;
        })()`), 'quick tools at ' + width);
      }
    }
    assert.ok(await evalJS('!document.getElementById("planInspector").getClientRects().length'));
    await click('toggleWorkPanel');
    const inspector = await evalJS(`(() => {
      const { left, right, width } = document.getElementById('planInspector').getBoundingClientRect();
      return { left, right, width };
    })()`);
    assert.ok(inspector.width >= 230 && inspector.left >= 0 && inspector.right <= 390, JSON.stringify(inspector));
    await click('toggleWorkPanel');
    await click('jumpToPanel');
    assert.equal(await evalJS('document.activeElement.closest("aside").id'), 'planPanel');
    assert.ok(await evalJS(`(() => {
      const menu = document.querySelector('.app-menu');
      const summary = menu.querySelector('summary');
      summary.click();
      if (!menu.open) return false;
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return !menu.open && document.activeElement === summary;
    })()`));
    web.debugger.detach();
    selected = [path.resolve(__dirname, '../examples/demo-opasen-izhod.evac.json')];
    await evalJS(`{
      const confirm = window.confirm;
      window.confirm = () => true;
      try { document.getElementById('openProject').click(); } finally { window.confirm = confirm; }
    }`);
    await waitFor('document.getElementById("projectNameLabel").textContent.includes("demo-opasen-izhod")');
    await evalJS(`{
      window.testCueNotes = [];
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) {
        window.testCueNotes.push(this.frequency.value);
        return start.apply(this, args);
      };
      void 0;
    }`);
    await click('simulationSound');
    await waitFor('document.getElementById("simulationSound").getAttribute("aria-pressed") === "true"');
    await click('run');
    await waitFor('window.testCueNotes.length >= 5');
    assert.deepEqual((await evalJS('window.testCueNotes')).slice(0, 5), [440, 587, 740, 740, 370]);
    await evalJS('document.getElementById("speedSelect").value = "8"');
    await waitFor('window.testCueNotes.includes(523)');
    assert.deepEqual((await evalJS('window.testCueNotes')).slice(-3), [392, 494, 523]);
    await click('stop');
    await click('simulationSound');
    assert.equal(await evalJS('document.getElementById("simulationSound").getAttribute("aria-pressed")'), 'false');
    await click('simulationSound');
    await waitFor('document.getElementById("simulationSound").getAttribute("aria-pressed") === "true"');
    for (const scenario of ['quake', 'flood', 'lockdown']) {
      await switchView('scenarios');
      await evalJS(`document.querySelector('[data-scenario="${scenario}"]').click()`);
      if (scenario === 'flood') await evalJS('document.getElementById("exFloodMax").value = "1"');
      await click('run');
      await waitFor('document.getElementById("emergencyAnnouncement").currentTime > 0');
      const source = await evalJS('document.getElementById("emergencyAnnouncement").currentSrc');
      const file = scenario === 'lockdown' ? 'lockdown-announcement-bg.mp3' : 'emergency-announcement-bg.mp3';
      assert.ok(source.endsWith('/' + file));
      await click('stop');
      assert.ok(await evalJS('document.getElementById("emergencyAnnouncement").paused'));
      assert.equal(await evalJS('document.getElementById("emergencyAnnouncement").currentTime'), 0);
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ startupMs: Math.round(startupMs), openMs: Math.round(openMs) }));
  } finally {
    for (const win of BrowserWindow.getAllWindows()) win.destroy();
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

run().then(() => app.exit(0), error => {
  console.error(error);
  app.exit(1);
});
