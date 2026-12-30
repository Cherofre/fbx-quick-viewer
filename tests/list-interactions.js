// Runs in the disposable Electron renderer. Keep real DOM events and menu
// handling, but intercept external file opens, native drag and persistence.
module.exports = async function checkListInteractions() {
    function check(ok, label) {
        if (!ok) throw Error(label);
    }
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const list = document.getElementById('file-list');
    const grid = document.getElementById('file-grid');
    const input = document.getElementById('search-input');
    const rows = list.getElementsByClassName('file-item');
    await frame();
    const restingFrame = renderer.info.render.frame;
    await frame();
    check(renderer.info.render.frame === restingFrame, 'empty canvas remains idle');
    camera.position.x += 10;
    await frame();
    check(renderer.info.render.frame > restingFrame, 'camera movement redraws');
    const cubeFrame = viewCube.renderer.info.render.frame;
    viewCube.hoverIndex = 0;
    await frame();
    check(viewCube.renderer.info.render.frame > cubeFrame, 'view cube hover redraws');
    viewCube.hoverIndex = undefined;
    camera.position.x -= 10;
    toggleGrid();
    toggleGrid();
    await frame();
    check(renderer.info.render.frame >= restingFrame + 3, 'grid redraws');

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(50, 50, 50), matStandard);
    currentModel = new THREE.Group();
    currentModel.add(mesh);
    scene.add(currentModel);
    await frame();
    const modelFrame = renderer.info.render.frame;
    await frame();
    check(modelFrame === renderer.info.render.frame, 'static model remains idle');
    const redraw = async (action, label) => {
        const before = renderer.info.render.frame;
        action();
        await frame();
        check(renderer.info.render.frame > before, label);
    };
    await redraw(toggleF3Mode, 'F3 wireframe');
    check(mesh.material === matWire, 'wireframe material');
    await redraw(toggleF4Mode, 'F4 edges');
    check(mesh.getObjectByName('__wireframe_overlay__'), 'edge overlay');
    await redraw(toggleF4Mode, 'remove edges');
    await redraw(toggleNormals, 'show normals');
    await redraw(toggleNormals, 'hide normals');
    await redraw(toggleDoubleSided, 'change face culling');
    await redraw(toggleDoubleSided, 'restore face culling');
    await redraw(toggleOriginMode, 'center model');
    await redraw(toggleOriginMode, 'restore original position');
    await redraw(() => setBaseMaterial('uv'), 'UV preview');
    document.getElementById('rotationSpeed').value = 90;
    const phase = uvRotationPhaseDegrees;
    const uvFrame = renderer.info.render.frame;
    await frame();
    check(uvRotationPhaseDegrees !== phase && renderer.info.render.frame >= uvFrame + 2, 'UV animation continues');
    document.getElementById('rotationSpeed').value = 0;
    await redraw(() => setBaseMaterial('standard'), 'return to standard');
    scene.remove(currentModel);
    currentModel = null;
    mesh.geometry.dispose();
    await frame();

    let selected, dragged;
    selectModelItem = item => { selected = item; };
    ipcRenderer = { ...ipcRenderer, startFbxDrag: file => { dragged = file; }, invoke: async () => true };
    currentBasePath = 'D:\\测试';
    allFilesData = Array.from({ length: 1102 }, (_, i) => {
        const name = '模型 & ' + String(i).padStart(4, '0') + '.fbx';
        return { name, relativePath: name, fullPath: 'D:\\测试\\' + name, date: 1700000000000 + i,
            uvMetadataStatus: 'detected', uvChannels: [] };
    });
    renderFileList();
    await frame();
    check(rows.length === 1102 && rows[0].title.includes('修改时间'), 'full date list');
    const height = list.scrollHeight;
    const original = rows[0];
    const tail = rows[1101];
    original.click();
    const oldSelection = selected;
    allFilesData = allFilesData.map(item => ({ ...item }));
    renderFileList();
    check(rows[0] === original && rows[1101] === tail && !list.querySelector('.file-item.active'),
        'unchanged groups retained and selection reset');
    original.click();
    check(selected !== oldSelection && selected === currentDisplayList[0], 'fresh item after reuse');
    const folder = allFilesData;
    currentBasePath = 'D:\\其他';
    allFilesData = folder.slice(0, 28);
    renderFileList();
    currentBasePath = 'D:\\测试';
    allFilesData = folder;
    renderFileList();
    check(rows[0] === original && rows[1101] === tail && !list.querySelector('.file-item.active'),
        'round trip to another directory');
    const first = currentDisplayList[0];
    first.date += 10000;
    renderFileList();
    check(rows[0] !== original && rows[1101] === tail &&
        rows[0].title.includes(new Date(first.date).toLocaleString()), 'only changed date group replaced');
    allFilesData.push({ ...first, name: '新增.fbx', relativePath: '新增.fbx', fullPath: 'D:\\测试\\新增.fbx' });
    renderFileList();
    check(rows.length === 1103 && list.textContent.includes('新增.fbx'), 'insert after reuse');
    allFilesData.pop();
    renderFileList();
    check(rows.length === 1102 && !list.textContent.includes('新增.fbx'), 'delete after reuse');
    const ensureVisible = async index => {
        await frame();
        const row = rows[index];
        const rect = row.getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        check(rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1 &&
            row.classList.contains('active') && selected === currentDisplayList[index], 'selection at ' + index);
        check(document.elementFromPoint(rect.left + 30, rect.top + rect.height / 2)?.closest('.file-item') === row,
            'hit test at ' + index);
    };
    selectFileByIndex(31);
    await ensureVisible(31);
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await ensureVisible(32);
    selectFileByIndex(1101);
    await ensureVisible(1101);
    list.scrollTop = 0;
    await frame();
    rows[1].click();
    await ensureVisible(1);
    rows[2].querySelector('.item-actions-button').click();
    check(ctxTargetIndex === 2 && fileMenu.style.display === 'block', 'actions button');
    rows[3].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    check(ctxTargetIndex === 3 && selected === currentDisplayList[3], 'context menu');
    document.body.click();
    rows[4].dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true }));
    check(dragged === currentDisplayList[4].fullPath, 'native drag path');
    const pinned = currentDisplayList[7];
    rows[7].querySelector('.fav-icon').click();
    check(currentDisplayList[0] === pinned && rows[0].querySelector('.fav-icon.active'), 'favorite pinned');
    toggleFavFilter();
    check(rows.length === 1 && currentDisplayList[0] === pinned, 'favorites filter');
    toggleFavFilter();
    rows[0].querySelector('.fav-icon').click();
    document.getElementById('sort-type').value = 'name';
    updateSort();
    toggleSortOrder();
    check(currentDisplayList[0] === allFilesData[0] && rows[0].title === allFilesData[0].name, 'name sort');

    const tagged = currentDisplayList[1000];
    updateFileUVMetadata(tagged, [{ name: 'uv2', label: 'UV2', partial: true }]);
    check(rows[1000].querySelector('.uv-badge')?.textContent === 'UV2*', 'off-screen UV badge');
    input.value = 'uv2';
    filterFiles(input.value);
    check(rows.length === 1 && currentDisplayList[0] === tagged, 'UV filter');
    input.value = 'no-result';
    filterFiles(input.value);
    check(!rows.length && list.textContent.includes('没有找到'), 'empty filter');
    clearSearchInput();
    check(rows.length === 1102, 'clear search');
    check(rows[1000].querySelector('.uv-badge')?.textContent === 'UV2*', 'badge survives reuse');
    updateFileUVMetadata(tagged, []);
    renderFileList();
    check(!rows[1000].querySelector('.uv-badge'), 'removed badge stays removed');
    temporaryDroppedFbxItem = { ...allFilesData[0], isTemporary: true };
    renderFileList();
    check(rows.length === 1102 && rows[0].textContent.includes('[临时]') && !rows[0].querySelector('.fav-icon'),
        'temporary item');
    temporaryDroppedFbxItem = null;
    allFilesData = allFilesData.slice(0, 65);
    for (const item of allFilesData) {
        thumbnailCache.set(getThumbnailCacheKey(item), 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=');
    }
    toggleViewMode();
    check(!rows.length && grid.children.length === 65, 'grid only');
    grid.children[35].click();
    check(grid.children[35].classList.contains('active') && selected === currentDisplayList[35], 'grid selection');
    updateFileUVMetadata(selected, [{ name: 'uv2', label: 'UV2' }]);
    check(grid.children[35].querySelector('.grid-uv-badge')?.textContent === 'UV2', 'grid badge');
    toggleViewMode();
    check(rows.length === 65 && !grid.children.length && rows[35].querySelector('.uv-badge')?.textContent === 'UV2',
        'list after grid');
    return { height, rowsAfterSwitch: rows.length };
};
