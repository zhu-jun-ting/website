(() => {
  'use strict';

  const rules = window.HexRules;
  const { names, terrain, types } = rules;
  const $ = id => document.getElementById(id);
  const board = $('board');
  const mapArea = $('map-area');
  const zoomControl = $('zoom');
  const controls = $('controls');
  const combatPopover = $('combat-popover');
  const popoverBody = $('popover-body');
  const referenceHexWidth = 78;
  let boardSpan;
  let game = rules.newGame();
  let selected = null;
  let targetId = null;
  let attackIds = [];
  let showSupply = false;
  let rolling = null;
  let resultCell = null;
  let hoveredCell = null;
  let reachable = new Map();
  let supplySource = null;
  let supplyNetworks;
  let supplyTrace;
  let movementTrace;
  let motionLayer;
  let animating = false;
  const echelon = { 营: 'II', 团: 'III', 旅: 'X', 师: 'XX', 军: 'XXX' };

  const statusIcons = { entrenched: ['▰', '堑壕'], disrupted: ['ϟ', '混乱'], acted: ['✓', '已行动'],
    moved: ['➜', '已移动'], defended: ['⊘', '已被攻击'] };
  const hexButtons = new Map();
  const roadMarks = new Map();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const hexHeight = Math.sqrt(3) / 2;
  const x = cell => cell.col * 0.75 + 0.5;
  const y = cell => cell.row + (cell.col % 2) * 0.5 + 0.5;
  const controllingUnits = id => rules.neighbors(game, id).map(neighbor => rules.at(game, neighbor))
    .filter(unit => unit && unit.side !== game.turn);

  function layer(className) {
    const element = document.createElement('div');
    element.className = className;
    element.setAttribute('aria-hidden', 'true');
    return element;
  }

  function lineBetween(a, b, className, perpendicular = false) {
    const line = document.createElement('span');
    const { width, height } = game.scenario;
    const span = (width - 1) * 0.75 + 1;
    const rows = height + 0.5;
    const angle = Math.atan2((y(b) - y(a)) * hexHeight, x(b) - x(a));
    line.className = className;
    line.style.left = `${(x(a) + x(b)) / (2 * span) * 100}%`;
    line.style.top = `${(y(a) + y(b)) / (2 * rows) * 100}%`;
    line.style.transform = `translate(-50%, -50%) rotate(${angle + (perpendicular ? Math.PI / 2 : 0)}rad)`;
    return line;
  }

  function buildBoard() {
    const { cells, rivers, roadEdges, width, height } = game.scenario;
    const span = boardSpan = (width - 1) * 0.75 + 1;
    const rows = height + 0.5;
    const physicalHeight = rows * hexHeight;
    board.style.setProperty('--board-span', span);
    board.style.setProperty('--board-rows', rows);
    board.style.aspectRatio = `${span} / ${physicalHeight}`;
    $('map-area').dataset.scenario = game.scenarioId;
    board.replaceChildren();
    hexButtons.clear();
    roadMarks.clear();
    for (const cell of cells) {
      const slot = document.createElement('div');
      slot.className = 'hex-slot';
      slot.style.left = `${(x(cell) - 0.5) / span * 100}%`;
      slot.style.top = `${(y(cell) - 0.5) / rows * 100}%`;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.cell = cell.id;
      const markers = document.createElement('div');
      markers.className = 'hex-markers';
      markers.setAttribute('aria-hidden', 'true');
      slot.append(button, markers);
      board.append(slot);
      hexButtons.set(cell.id, button);
    }
    const roads = layer('road-layer');
    for (const [key, [a, b]] of roadEdges) {
      const road = lineBetween(a, b, 'road-segment');
      roads.append(road);
      roadMarks.set(key, road);
    }
    board.append(roads);
    const edges = layer('river-layer');
    for (const { a, b, bridge } of rivers.values()) {
      edges.append(lineBetween(a, b, `river-edge${bridge ? ' bridge' : ''}`, true));
    }
    supplyTrace = layer('supply-trace');
    movementTrace = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    movementTrace.classList.add('movement-trace');
    movementTrace.setAttribute('aria-hidden', 'true');
    movementTrace.setAttribute('viewBox', `0 0 ${span} ${physicalHeight}`);
    movementTrace.innerHTML = `<defs><marker id="move-arrowhead" viewBox="0 0 10 8" refX="9" refY="4"
      markerWidth=".22" markerHeight=".17" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 10 4 0 8Z"/></marker></defs>
      <polyline marker-end="url(#move-arrowhead)"/>`;
    motionLayer = layer('motion-layer');
    board.append(edges, supplyTrace, movementTrace, motionLayer);
    applyZoom();
  }

  function applyZoom() {
    const zoom = zoomControl.value;
    const large = game.scenarioId === 'crossing';
    board.dataset.zoom = zoom;
    board.style.removeProperty('width');
    board.style.setProperty('--detail-width', large ? '1010px' : '530px');
    board.style.setProperty('--zoom-width', large ? '1330px' : '745px');
    board.style.setProperty('--max-width', large ? '1150px' : '720px');
  }

  function zoomAround(clientX, clientY, changeZoom) {
    const before = board.getBoundingClientRect();
    const boardX = (clientX - before.left) / before.width;
    const boardY = (clientY - before.top) / before.height;
    changeZoom();
    const after = board.getBoundingClientRect();
    mapArea.scrollLeft += after.left + after.width * boardX - clientX;
    mapArea.scrollTop += after.top + after.height * boardY - clientY;
    placeCombatPreview();
  }

  function resetSelection() {
    selected = targetId = null;
    attackIds = [];
  }

  function toggleAttacker(id) {
    attackIds = attackIds.includes(id) ? attackIds.filter(entry => entry !== id) : [...attackIds, id];
  }

  function unitStatuses(unit) {
    return Object.entries(statusIcons).filter(([status]) => unit[status] &&
      (status !== 'moved' && status !== 'acted' || unit.side === game.turn) &&
      (status !== 'defended' || game.scenarioId === 'crossing') &&
      (status !== 'moved' || game.phase === 'move')).map(([, entry]) => entry);
  }

  function statusMarkup(unit) {
    return unitStatuses(unit).map(([icon, label]) => `<span class="status-symbol" role="img" aria-label="${label}" title="${label}">${icon}</span>`).join('');
  }

  function unitDesignation(unit) {
    const division = unit.division ? `<strong>第${unit.division}师</strong>` : '';
    const subdivision = unit.size === '师' ? '' : `<span class="unit-number">${unit.number}</span>`;
    return `<span class="unit-designation">${division}${subdivision}</span>`;
  }

  function counter(unit, supplied) {
    const active = attackIds.includes(unit.id) || (game.pending?.advance && game.pending.participants.includes(unit.id));
    const movement = game.phase === 'move' && game.turn === unit.side ? unit.remainingMovement : unit.movement;
    return `<span class="counter ${unit.side}${unit.disrupted ? ' disrupted' : ''}${unit.steps === 1 ? ' reduced' : ''}${active ? ' active' : ''}">
      ${unitDesignation(unit)}
      <span class="unit-emblem">
        <span class="echelon">${echelon[unit.size]}</span>
        <img class="unit-icon" src="symbols/${unit.type}.svg" alt="" draggable="false">
      </span>
      <span class="unit-branch">${types[unit.type].name}</span>
      <span class="statline"><b>${rules.attackValue(unit)}</b><b>${rules.defenseValue(unit)}</b><b>${movement}</b></span>
      <span class="status-stack">${statusMarkup(unit)}</span>
      ${supplied ? '' : `<span class="shortage-badge" title="断供 ${unit.outOfSupplyTurns} 回合">${unit.outOfSupplyTurns}</span>`}
    </span>`;
  }

  function renderBoard(retreatAction) {
    reachable = rules.reach(game, rules.unitById(game, selected));
    const zone = rules.enemyZone(game, game.turn);
    const supply = supplyNetworks = { red: rules.supplyNetwork(game, 'red'), blue: rules.supplyNetwork(game, 'blue') };
    const activeSupply = supply[game.turn];
    for (const [key, road] of roadMarks) road.classList.toggle('connected', showSupply && activeSupply.edges.has(key));
    for (const cell of game.scenario.cells) {
      const hex = hexButtons.get(cell.id);
      const unit = rules.at(game, cell.id);
      const move = reachable.has(cell.id);
      const retreat = retreatAction?.paths.has(cell.id);
      const route = reachable.get(cell.id);
      const depotActive = cell.depot && supply[cell.depot].depots.includes(cell.id);
      hex.className = ['hex', (cell.col + 2 * cell.row) % 3 === 0 && 'alt', zone.has(cell.id) && 'zoned',
        cell.kind, cell.objective && 'objective', cell.exit && 'exit', move && 'move-option', retreat && 'retreat-option',
        cell.depot && `depot depot-${cell.depot}`, cell.depot && !depotActive && 'depot-cut',
        showSupply && activeSupply.supplied.has(cell.id) && 'supplied', unit && 'occupied',
        unit && unit.id === targetId && 'target', unit && (unit.id === selected || unit === retreatAction?.unit) && 'selected',
        game.pending?.advance && !retreatAction && cell.id === game.pending.targetCell && 'advance-cell',
      ].filter(Boolean).join(' ');
      const supplied = unit && supply[unit.side].supplied.has(cell.id);
      const description = [cell.id, terrain[cell.kind].name, cell.objective, cell.exit && '西侧突破口',
        cell.depot && `${names[cell.depot]}补给点${depotActive ? '' : '（受阻）'}`,
        unit && rules.unitName(unit), unit?.division && unit.size !== '师' && `隶属第${unit.division}师`,
        ...(unit ? unitStatuses(unit).map(([, label]) => label) : []),
        unit && (unit.steps === 1 ? '减员' : '满员'), unit && (supplied ? '有补给' : `断供 ${unit.outOfSupplyTurns} 回合`),
        game.phase === 'move' && unit?.side === game.turn && `剩余 ${unit.remainingMovement} 点移动力`,
        move && `可移动 (${route.cost} 点)`,
        move && zone.has(cell.id) && `进入${controllingUnits(cell.id).map(rules.unitName).join('、')}控制区，必须停止`,
        retreat && '可撤退',
      ].filter(Boolean).join('，');
      hex.setAttribute('aria-label', description);
      hex.title = description;
      const features = [cell.kind === 'forest' && '<span class="terrain-icon forest-icon">♠</span>',
        cell.kind === 'mountain' && '<span class="terrain-icon mountain-icon">▲</span>',
        cell.objective && '<span class="objective-mark">◆</span>', cell.exit && '<span class="exit-mark">⇤</span>',
      ].filter(Boolean).join('');
      hex.innerHTML = `<span class="coord" aria-hidden="true">${cell.id}</span>
        <span class="hex-features${unit ? ' occupied' : ''}" aria-hidden="true">${features}</span>
        ${move || retreat ? `<span class="path-dot" aria-hidden="true">${route?.cost ?? ''}</span>` : ''}`;
      hex.nextElementSibling.innerHTML = unit ? counter(unit, supplied) : '';
    }
    renderSupplyTrace();
    renderMovementTrace();
  }

  function renderSupplyTrace() {
    const unit = hoveredCell && rules.at(game, hoveredCell);
    const summary = $('supply-summary');
    const previousSource = hexButtons.get(supplySource);
    previousSource?.classList.remove('supply-source');
    supplySource = null;
    supplyTrace.replaceChildren();
    if (!unit || animating) {
      summary.textContent = `${names[game.turn]} · ${supplyNetworks[game.turn].depots.length} 个可用补给点`;
      return;
    }
    const network = supplyNetworks[unit.side];
    const path = rules.supplyPath(network, hoveredCell);
    if (!path.length) {
      summary.textContent = `${hoveredCell} · 无可用补给线路`;
      return;
    }
    supplySource = path.at(-1);
    hexButtons.get(supplySource)?.classList.add('supply-source');
    const routeInfo = network.road.has(hoveredCell) ? '道路' : `${network.fieldCost.get(hoveredCell)}/${network.radius} 点`;
    summary.textContent = path.length === 1 ? `${hoveredCell} · 本格补给点` : `${hoveredCell} → ${supplySource} 补给点 · ${routeInfo}`;
    const { cellMap } = game.scenario;
    for (let i = 1; i < path.length; i++) {
      const line = lineBetween(cellMap.get(path[i - 1]), cellMap.get(path[i]), 'trace-segment');
      line.dataset.edge = `${path[i - 1]} ${path[i]}`;
      supplyTrace.append(line);
    }
  }

  function renderMovementTrace() {
    for (const hex of board.querySelectorAll('.move-through, .move-destination, .move-zoc, .zoc-preview, .zoc-source')) {
      hex.classList.remove('move-through', 'move-destination', 'move-zoc', 'zoc-preview', 'zoc-source');
    }
    const arrow = movementTrace.querySelector('polyline');
    const route = !animating && reachable.get(hoveredCell);
    if (!route) {
      arrow.removeAttribute('points');
      return;
    }
    const points = route.path.map(id => {
      const cell = game.scenario.cellMap.get(id);
      return [x(cell), y(cell) * hexHeight];
    });
    const [fromX, fromY] = points.at(-2);
    const [toX, toY] = points.at(-1);
    const gap = .24 / Math.hypot(toX - fromX, toY - fromY);
    points[points.length - 1] = [toX + (fromX - toX) * gap, toY + (fromY - toY) * gap];
    arrow.setAttribute('points', points.map(point => point.join(',')).join(' '));
    for (const id of route.path.slice(1, -1)) hexButtons.get(id).classList.add('move-through');
    const destination = hexButtons.get(hoveredCell);
    destination.classList.add('move-destination');
    for (const enemy of controllingUnits(hoveredCell)) {
      destination.classList.add('move-zoc');
      hexButtons.get(enemy.position).classList.add('zoc-source');
      for (const id of rules.neighbors(game, enemy.position)) hexButtons.get(id).classList.add('zoc-preview');
    }
  }

  function setBoardHover(cell) {
    if (hoveredCell === cell) return;
    hoveredCell = cell;
    renderSupplyTrace();
    renderMovementTrace();
  }

  function snapshotCounter(unit) {
    const old = hexButtons.get(unit.position)?.nextElementSibling.querySelector('.counter');
    return { id: unit.id, cell: unit.position, steps: unit.steps, card: old?.cloneNode(true) };
  }

  function motionToken(snapshot, kind) {
    const token = document.createElement('span');
    token.className = `hex-slot motion-token ${kind}`;
    token.append(snapshot.card);
    motionLayer.append(token);
    return token;
  }

  function cellPosition(id) {
    const slot = hexButtons.get(id)?.parentElement;
    return { left: slot.style.left, top: slot.style.top };
  }

  function showChanges({ travel, impact, losses = [] } = {}) {
    if (reducedMotion.matches || typeof board.animate !== 'function' || (!travel && !impact && !losses.length)) {
      render();
      return;
    }
    animating = true;
    render();
    const animations = [];
    if (travel?.card) {
      const token = motionToken(travel, travel.kind);
      const destination = travel.path.at(-1);
      const settled = hexButtons.get(destination).nextElementSibling.querySelector('.counter');
      settled?.classList.add('in-motion');
      animations.push(token.animate(travel.path.map(cellPosition), {
        duration: Math.min(950, 150 * (travel.path.length - 1) + 95), easing: 'linear', fill: 'both',
      }));
    }
    if (impact) {
      const flash = document.createElement('div');
      flash.className = 'hex-slot impact-flash';
      Object.assign(flash.style, cellPosition(impact));
      motionLayer.append(flash);
      animations.push(flash.animate([{ opacity: 0, scale: '.7' }, { opacity: 1, scale: '1', offset: .2 },
        { opacity: 0, scale: '1.14' }], { duration: 360, easing: 'ease-out' }));
    }
    for (const loss of losses) {
      const survivor = rules.unitById(game, loss.id);
      if (survivor && survivor.steps === loss.steps) continue;
      if (survivor) {
        const card = hexButtons.get(survivor.position).nextElementSibling.querySelector('.counter');
        if (card) animations.push(card.animate([{ filter: 'brightness(1.55)' }, { filter: 'brightness(1)' }], 300));
      } else if (loss.card) {
        const token = motionToken(loss, 'eliminated');
        Object.assign(token.style, cellPosition(loss.cell));
        animations.push(token.animate([{ opacity: 1, scale: '1' }, { opacity: 0, scale: '.75' }],
          { duration: 390, easing: 'ease-in', fill: 'both' }));
      }
    }
    Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      motionLayer.replaceChildren();
      animating = false;
      render();
    });
  }

  function travelUnit(unit, path, kind, apply) {
    const travel = { ...snapshotCounter(unit), path, kind };
    if (!apply()) return;
    resultCell = null;
    showChanges({ travel });
  }

  function advanceUnit(unit) {
    const target = game.pending.targetCell;
    travelUnit(unit, [unit.position, target], 'advancing', () => rules.advance(game, unit.id));
  }

  function unitDetails(unit) {
    const supplied = rules.supplyNetwork(game, unit.side).supplied.has(unit.position);
    return `<div class="unit-details"><strong>${rules.unitName(unit)} · ${unit.position}</strong>
      <span class="detail-status">${statusMarkup(unit)}</span>
      ${unit.division && unit.size !== '师' ? `<p class="detail-values">隶属第${unit.division}师</p>` : ''}
      <p class="detail-values">攻击 <strong>${rules.attackValue(unit)}</strong>　防御 <strong>${rules.defenseValue(unit)}</strong>　
        ${game.phase === 'move' && unit.side === game.turn ? `剩余移动 <strong>${unit.remainingMovement} / ${unit.movement}</strong>` : `移动 <strong>${unit.movement}</strong>`}</p>
      <p class="detail-values">${unit.steps === 2 ? '满员' : '减员'} · ${supplied ? '有补给' : `断供 ${unit.outOfSupplyTurns} 回合`}</p></div>`;
  }

  function battleResult() {
    const battle = game.lastBattle;
    if (!battle) return '';
    return `<div class="last-result"><strong>掷出 ${battle.die} · ${battle.result}</strong> ${battle.text}
      <p class="detail-values">${battle.attack}:${battle.defense} → CRT ${battle.column}</p></div>`;
  }

  function attackControls(target) {
    const pool = rules.attackersFor(game, target);
    const forecast = rules.preview(game, target, attackIds);
    const { attack, defense, baseDefense, columnName, attackers, results, modifiers } = forecast;
    const contributions = attackers.map(unit => rules.attackValue(unit)).join(' + ');
    const list = pool.map(unit => `<label><input type="checkbox" id="pick-${unit.id}" data-attacker="${unit.id}"
      ${attackIds.includes(unit.id) ? 'checked' : ''}><span>${rules.designation(unit)} · ${unit.position}</span>
      <small>攻 ${rules.attackValue(unit)} ${rules.riverAt(game, unit.position, target.position) ? '<i class="legend-river" role="img" aria-label="跨河" title="跨河"></i>' : ''}${unit.entrenched ? statusMarkup(unit) : ''}</small></label>`).join('');
    const outcomes = results.map((result, index) => `<li data-result="${result}"><span class="die" aria-label="骰点 ${index + 1}">${index + 1}</span>
      <strong>${result}</strong><span>${rules.resultText(result, index + 1)}</span></li>`).join('');
    const oddsNote = attackers.length ? `攻 ${contributions} = ${attack} · 守方防 ${baseDefense} → ${defense}
      ${modifiers.length ? `（${modifiers.join('、')}${modifiers.length > 1 ? '，取最高防御' : ''}）` : ''}
      ${columnName ? '' : '。低于 1:2，无法进攻。'}` : '至少选择一枚参战算子。';
    return `<div class="popover-header"><p class="action-target">${target.position} · ${rules.unitName(target)} <span class="detail-status">${statusMarkup(target)}</span></p>
      <button id="close-preview" class="popover-close" type="button" aria-label="关闭进攻预览">×</button></div>
      <div class="attack-list" role="group" aria-label="参战算子">${list || (target.defended && game.scenarioId === 'crossing'
        ? '<p class="hint">这个算子在本阶段已被攻击。</p>' : '<p class="hint">当前没有可参战的相邻算子。</p>')}</div>
      <section aria-label="掷骰前预览" aria-live="polite">
        <div class="ratio"><div><small>实际攻防比</small><strong>${attack}:${defense}</strong></div><span>→</span>
        <div><small>CRT 列</small><strong class="crt-column">${columnName || '—'}</strong></div></div>
        <small class="ratio-note">${oddsNote}</small>
        ${outcomes ? `<ol class="outcomes" aria-label="每个骰点的结果">${outcomes}</ol>` : ''}
      </section>
      <button id="roll" class="button primary wide" type="button" ${columnName ? '' : 'disabled'}>掷骰并结算</button>`;
  }

  const pips = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];

  function diceFace(die) {
    return Array.from({ length: 9 }, (_, index) => `<i${pips[die].includes(index) ? ' class="pip"' : ''}></i>`).join('');
  }

  function diceMarkup(die, animate) {
    const battle = game.lastBattle;
    const pending = game.pending;
    const message = pending?.retreatIds.length ? '点金色格完成撤退' : pending?.advance ? '可选择一枚参战算子推进' : '';
    return `<div class="dice-result">
      <div id="dice-face" class="dice-face${animate ? ' rolling' : ''}" aria-hidden="true">${diceFace(die)}</div>
      <div class="dice-copy" ${animate ? '' : 'role="status"'}>
        ${animate ? '<strong>正在掷骰…</strong>' : `<strong>掷出 <em>${die}</em> · ${battle.result}</strong><span>${battle.text}</span>${message ? `<small>${message}</small>` : ''}`}
      </div>
      ${animate ? '' : '<button id="close-preview" class="popover-close" type="button" aria-label="关闭战斗结果">×</button>'}
    </div>`;
  }

  function startRoll() {
    const target = rules.unitById(game, targetId);
    if (rolling || !target || !rules.preview(game, target, attackIds).columnName) return;
    const roll = { die: rules.rollD6(), target: target.id, cell: target.position, participants: [...attackIds] };
    rolling = roll;
    render();
    const animate = !reducedMotion.matches;
    const timer = animate ? window.setInterval(() => {
      const face = $('dice-face');
      if (face) face.innerHTML = diceFace(rules.rollD6());
    }, 92) : null;
    window.setTimeout(() => {
      if (timer !== null) window.clearInterval(timer);
      if (rolling !== roll) return;
      rolling = null;
      const losses = [roll.target, ...roll.participants].map(id => rules.unitById(game, id)).filter(Boolean).map(snapshotCounter);
      if (rules.rollBattle(game, roll.target, roll.participants, roll.die)) resultCell = roll.cell;
      resetSelection();
      showChanges(resultCell ? { impact: roll.cell, losses } : {});
    }, animate ? 790 : 160);
  }

  function placeCombatPreview() {
    if (combatPopover.hidden) return;
    const target = rules.unitById(game, targetId);
    const hitCell = hexButtons.get(rolling?.cell || resultCell || target?.position);
    const marker = hitCell?.nextElementSibling.querySelector('.counter') || hitCell;
    if (!marker) return;
    const box = marker.getBoundingClientRect();
    const view = $('map-area').getBoundingClientRect();
    const centerX = box.left + box.width / 2;
    const centerY = box.top + box.height / 2;
    const edge = 8;
    const gap = 9;
    const usableTop = Math.max(0, view.top);
    const usableBottom = Math.min(window.innerHeight, view.bottom);
    const offscreen = centerX < Math.max(0, view.left) || centerX > Math.min(window.innerWidth, view.right) ||
      centerY < usableTop || centerY > usableBottom;
    combatPopover.toggleAttribute('data-offscreen', offscreen);
    if (offscreen) return;

    const spaceAbove = box.top - edge;
    const spaceBelow = window.innerHeight - box.bottom - edge;
    const below = spaceAbove < popoverBody.scrollHeight + gap + 2 && spaceBelow > spaceAbove;
    combatPopover.style.setProperty('--popover-height', `${Math.max(72, (below ? spaceBelow : spaceAbove) - gap - 2)}px`);
    const { width, height } = combatPopover.getBoundingClientRect();
    const left = Math.min(Math.max(edge, centerX - width / 2), window.innerWidth - width - edge);
    const proposedTop = below ? box.bottom + gap : box.top - height - gap;
    const top = Math.min(Math.max(edge, proposedTop), window.innerHeight - height - edge);
    combatPopover.style.left = `${left}px`;
    combatPopover.style.top = `${top}px`;
    combatPopover.style.setProperty('--anchor-x', `${Math.min(Math.max(centerX - left, 13), width - 13)}px`);
    combatPopover.toggleAttribute('data-below', below);
  }

  function renderCombatPreview() {
    const target = rules.unitById(game, targetId);
    const showResult = Boolean(resultCell && game.lastBattle);
    if (!rolling && !showResult && (!target || game.pending || game.winner)) {
      combatPopover.hidden = true;
      return;
    }
    const focusedId = combatPopover.contains(document.activeElement) ? document.activeElement.id : null;
    const scroll = popoverBody.scrollTop;
    combatPopover.classList.toggle('dice-popover', Boolean(rolling || showResult));
    popoverBody.innerHTML = rolling ? diceMarkup(1, true) : showResult ? diceMarkup(game.lastBattle.die, false) : attackControls(target);
    combatPopover.hidden = false;
    popoverBody.scrollTop = scroll;
    placeCombatPreview();
    if (focusedId) $(focusedId)?.focus({ preventScroll: true });
  }

  function renderControls(retreatAction) {
    const unit = rules.unitById(game, selected);
    const target = rules.unitById(game, targetId);
    const next = $('next');
    const focusedId = controls.contains(document.activeElement) ? document.activeElement.id : null;
    let title;
    let hint;
    let markup = '';
    if (game.winner) {
      title = game.winner === 'draw' ? '平局' : `${names[game.winner]}获胜`;
      hint = game.log.at(-1).split(' · ').at(-1);
      markup = battleResult();
    } else if (retreatAction) {
      title = '选择撤退落点';
      const actualSteps = retreatAction.paths.values().next().value.length - 1;
      hint = `${rules.unitName(retreatAction.unit)}须退 ${actualSteps} 格${actualSteps > retreatAction.steps ? '（原落点被友军占据）' : ''}。点棋盘上的金色格。`;
      markup = battleResult();
    } else if (game.pending?.advance) {
      title = '战后推进';
      hint = `可选一枚参战算子进入 ${game.pending.targetCell}。`;
      const options = game.pending.participants.map(id => {
        const participant = rules.unitById(game, id);
        return `<button class="button wide" type="button" data-advance="${id}">${rules.unitName(participant)}推进到 ${game.pending.targetCell}</button>`;
      }).join('');
      markup = `${battleResult()}<div class="attack-list">${options}</div><button id="skip-advance" class="button wide" type="button">跳过推进</button>`;
    } else if (game.phase === 'move') {
      title = '移动算子';
      hint = !unit ? '点己方算子，查看它能移动到哪里。' : unit.disrupted ? '混乱单位本回合无法移动。' :
        unit.remainingMovement ? '可分段移动，圆点数字是这一步的花费。' : '该算子本回合无法继续移动。';
      if (unit) markup = unitDetails(unit);
    } else if (target) {
      title = '战斗阶段';
      hint = '';
    } else {
      title = '选择攻击目标';
      hint = '点敌方算子发起合击，或点己方未移动的算子挖壕。';
      if (unit) {
        markup = unitDetails(unit);
        if (rules.canDig(game, unit)) markup += '<button id="dig" class="button wide" type="button">原地挖壕 · 防御 ×2，攻击减半</button>';
      } else markup = battleResult();
    }
    $('action-title').textContent = title;
    $('action-hint').textContent = hint;
    controls.innerHTML = markup;
    if (focusedId) $(focusedId)?.focus({ preventScroll: true });
    next.hidden = Boolean(game.winner);
    next.disabled = Boolean(game.pending || rolling || animating);
    next.textContent = game.phase === 'move' ? '进入战斗阶段 →' : '结束回合 →';
  }

  function render() {
    const retreatAction = rules.currentRetreat(game);
    $('round').textContent = `第 ${game.round} / ${game.scenario.rounds} 轮`;
    $('turn').textContent = game.winner ? '对局结束' : `${names[game.turn]} · ${game.phase === 'move' ? '移动阶段' : '战斗阶段'}`;
    const large = game.scenarioId === 'crossing';
    $('exit-legend').hidden = $('defended-legend').hidden = !large;
    $('score').setAttribute('aria-label', large ? '存活算子' : '比分');
    $('red-score').textContent = large ? game.units.filter(unit => unit.side === 'red').length : game.scores.red;
    $('blue-score').textContent = large ? game.units.filter(unit => unit.side === 'blue').length : game.scores.blue;
    $('restart').disabled = $('scenario').disabled = $('supply-toggle').disabled = Boolean(rolling || animating);
    $('mission').textContent = large ? '红方在第四轮结束时占据 L5 石桥镇或 M8 白岭高地。蓝方守住两处，或从 A5–A7 突破。' :
      '占住 E4，在己方回合开始时得分。先到 3 分获胜。';
    $('phase-track').innerHTML = `<span ${game.phase === 'move' ? 'aria-current="step"' : ''}>移动</span><b aria-hidden="true">→</b>
      <span ${game.phase === 'combat' ? 'aria-current="step"' : ''}>战斗</span>`;
    renderBoard(retreatAction);
    renderControls(retreatAction);
    renderCombatPreview();
    $('log').replaceChildren(...game.log.slice().reverse().map(message => {
      const li = document.createElement('li');
      li.textContent = message;
      return li;
    }));
  }

  board.addEventListener('click', event => {
    const button = event.target.closest('button[data-cell]');
    if (!button || game.winner || rolling || animating) return;
    const id = button.dataset.cell;
    const unit = rules.at(game, id);
    if (game.pending) {
      const retreat = rules.currentRetreat(game);
      const path = retreat?.paths.get(id);
      if (path) travelUnit(retreat.unit, path, 'retreating', () => rules.retreat(game, id));
      else if (!retreat && unit && game.pending.participants.includes(unit.id)) advanceUnit(unit);
      return;
    } else if (game.phase === 'move') {
      if (unit?.side === game.turn) selected = selected === unit.id ? null : unit.id;
      else {
        const moving = rules.unitById(game, selected);
        const route = rules.reach(game, moving).get(id);
        if (route) return travelUnit(moving, route.path, 'moving', () => rules.move(game, moving.id, id));
        selected = null;
      }
    } else if (unit?.side === game.turn && rules.attackersFor(game, rules.unitById(game, targetId)).includes(unit)) {
      toggleAttacker(unit.id);
    } else {
      resetSelection();
      if (unit?.side === game.turn) selected = unit.id;
      else if (unit) {
        targetId = unit.id;
        attackIds = rules.attackersFor(game, unit).map(attacker => attacker.id);
      }
    }
    resultCell = null;
    render();
  });

  combatPopover.addEventListener('change', event => {
    if (!event.target.dataset.attacker) return;
    toggleAttacker(event.target.dataset.attacker);
    render();
  });

  function controlClick(event) {
    const button = event.target.closest('button');
    if (!button || button.disabled || rolling || animating) return;
    const target = rules.unitById(game, targetId);
    if (button.id === 'close-preview') {
      resultCell = null;
      resetSelection();
      render();
      if (target) hexButtons.get(target.position)?.focus({ preventScroll: true });
      return;
    }
    if (button.id === 'dig') rules.dig(game, selected);
    else if (button.id === 'roll') return startRoll();
    else if (button.id === 'skip-advance') rules.advance(game);
    else if (button.dataset.advance) return advanceUnit(rules.unitById(game, button.dataset.advance));
    else return;
    resultCell = null;
    render();
  }

  controls.addEventListener('click', controlClick);
  combatPopover.addEventListener('click', controlClick);
  window.addEventListener('resize', placeCombatPreview);
  window.addEventListener('scroll', placeCombatPreview, { capture: true, passive: true });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !combatPopover.hidden) $('close-preview')?.click();
  });

  $('next').addEventListener('click', () => {
    if (rolling || animating) return;
    if (!rules.nextPhase(game)) return;
    resultCell = null;
    resetSelection();
    render();
  });

  function startScenario() {
    game = rules.newGame($('scenario').value);
    hoveredCell = supplySource = null;
    resultCell = null;
    resetSelection();
    zoomControl.value = game.scenarioId === 'crossing' || window.matchMedia('(max-width: 550px)').matches ? 'detail' : 'fit';
    buildBoard();
    render();
    mapArea.scrollLeft = Math.max(0, (mapArea.scrollWidth - mapArea.clientWidth) / 2);
    mapArea.scrollTop = Math.max(0, (mapArea.scrollHeight - mapArea.clientHeight) / 2);
  }

  $('restart').addEventListener('click', startScenario);
  $('scenario').addEventListener('change', startScenario);
  $('supply-toggle').addEventListener('click', event => {
    showSupply = !showSupply;
    event.currentTarget.setAttribute('aria-pressed', String(showSupply));
    event.currentTarget.textContent = showSupply ? '隐藏补给线' : '显示补给线';
    render();
  });
  zoomControl.addEventListener('change', () => {
    if (zoomControl.value === 'custom') return;
    setBoardHover(null);
    const rect = mapArea.getBoundingClientRect();
    zoomAround(rect.left + mapArea.clientWidth / 2, rect.top + mapArea.clientHeight / 2, applyZoom);
  });

  let pan = null;
  let suppressClick = false;

  mapArea.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || event.buttons || animating) return;
    setBoardHover(event.target.closest('.hex')?.dataset.cell ?? null);
  });
  mapArea.addEventListener('pointerleave', () => setBoardHover(null));
  board.addEventListener('focusin', event => {
    if (event.target.matches('.hex:focus-visible')) setBoardHover(event.target.dataset.cell);
  });
  board.addEventListener('focusout', event => {
    if (!board.contains(event.relatedTarget)) setBoardHover(null);
  });

  mapArea.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    if (!board.contains(event.target)) return;
    pan = { id: event.pointerId, x: event.clientX, y: event.clientY,
      left: mapArea.scrollLeft, top: mapArea.scrollTop, started: false };
  });

  window.addEventListener('pointermove', event => {
    if (pan?.id !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      endPan(event);
      return;
    }
    const x = event.clientX - pan.x;
    const y = event.clientY - pan.y;
    if (!pan.started) {
      if (Math.hypot(x, y) < 5) return;
      pan.started = true;
      setBoardHover(null);
      mapArea.setPointerCapture(event.pointerId);
      mapArea.classList.add('panning');
    }
    event.preventDefault();
    mapArea.scrollLeft = pan.left - x;
    mapArea.scrollTop = pan.top - y;
  });

  function endPan(event) {
    if (pan?.id !== event.pointerId) return;
    suppressClick = pan.started;
    pan = null;
    mapArea.classList.remove('panning');
  }

  window.addEventListener('pointerup', endPan, true);
  window.addEventListener('pointercancel', endPan, true);
  mapArea.addEventListener('lostpointercapture', endPan);
  mapArea.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  mapArea.addEventListener('wheel', event => {
    if (!event.deltaY || event.ctrlKey || event.metaKey || event.shiftKey || pan?.started) return;
    event.preventDefault();
    const current = board.getBoundingClientRect().width;
    const padding = getComputedStyle(mapArea);
    const usable = mapArea.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight);
    const minimum = Math.min(usable, parseFloat(getComputedStyle(board).getPropertyValue('--max-width')));
    const maximum = game.scenarioId === 'crossing' ? 2200 : 1400;
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? mapArea.clientHeight : 1);
    const width = Math.min(maximum, Math.max(minimum, current * Math.exp(-pixels * .0018)));
    if (Math.abs(width - current) < .5) return;
    setBoardHover(null);
    zoomAround(event.clientX, event.clientY, () => {
      board.dataset.zoom = 'custom';
      board.style.width = `${width}px`;
      $('custom-zoom').textContent = `缩放 ${Math.round(width / minimum * 100)}%`;
      zoomControl.value = 'custom';
    });
  }, { passive: false });

  startScenario();
  new ResizeObserver(([entry]) => {
    board.style.setProperty('--counter-scale', entry.contentRect.width / (boardSpan * referenceHexWidth));
    placeCombatPreview();
  }).observe(board);
})();
