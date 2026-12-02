(() => {
  'use strict';

  const rules = window.HexRules;
  const { names, terrain, types, effects } = rules;
  const $ = id => document.getElementById(id);
  const board = $('board');
  const controls = $('controls');
  const combatPopover = $('combat-popover');
  const popoverBody = $('popover-body');
  let game = rules.newGame();
  let selected = null;
  let targetId = null;
  let attackIds = [];

  const statusIcons = { entrenched: ['▰', '堑壕'], disrupted: ['ϟ', '混乱'], acted: ['✓', '已行动'],
    moved: ['➜', '已移动'], defended: ['⊘', '已被攻击'] };
  const hexButtons = new Map();

  function buildBoard() {
    const { cells, rivers, width, height } = game.scenario;
    const span = (width - 1) * 0.75 + 1;
    const rows = height + 0.5;
    const physicalHeight = rows * Math.sqrt(3) / 2;
    board.style.setProperty('--board-span', span);
    board.style.setProperty('--board-rows', rows);
    board.style.aspectRatio = `${span} / ${physicalHeight}`;
    $('map-area').dataset.scenario = game.scenarioId;
    board.replaceChildren();
    hexButtons.clear();
    const x = cell => cell.col * 0.75 + 0.5;
    const y = cell => cell.row + (cell.col % 2) * 0.5 + 0.5;
    for (const cell of cells) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.cell = cell.id;
      button.style.left = `${(x(cell) - 0.5) / span * 100}%`;
      button.style.top = `${(y(cell) - 0.5) / rows * 100}%`;
      board.append(button);
      hexButtons.set(cell.id, button);
    }
    const edges = document.createElement('div');
    edges.className = 'river-layer';
    edges.setAttribute('aria-hidden', 'true');
    for (const { a, b, bridge } of rivers.values()) {
      const edge = document.createElement('span');
      const angle = Math.atan2((y(b) - y(a)) * Math.sqrt(3) / 2, x(b) - x(a));
      edge.className = `river-edge${bridge ? ' bridge' : ''}`;
      edge.style.left = `${(x(a) + x(b)) / (2 * span) * 100}%`;
      edge.style.top = `${(y(a) + y(b)) / (2 * rows) * 100}%`;
      edge.style.transform = `translate(-50%, -50%) rotate(${angle + Math.PI / 2}rad)`;
      edges.append(edge);
    }
    board.append(edges);
    applyZoom();
  }

  function applyZoom() {
    const zoom = $('zoom').value;
    const large = game.scenarioId === 'crossing';
    board.dataset.zoom = zoom;
    board.style.setProperty('--detail-width', large ? '1010px' : '530px');
    board.style.setProperty('--zoom-width', large ? '1330px' : '745px');
    board.style.setProperty('--max-width', large ? '1150px' : '720px');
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

  function counter(unit) {
    const active = attackIds.includes(unit.id) || (game.pending?.advance && game.pending.participants.includes(unit.id));
    return `<span class="counter ${unit.side}${unit.disrupted ? ' disrupted' : ''}${active ? ' active' : ''}">
      <span class="unit-designation"><b>${unit.number}${unit.size}</b><span>${types[unit.type].name}</span></span>
      <img class="unit-icon" src="symbols/${unit.type}.svg" alt="" draggable="false">
      <span class="statline"><b>${rules.attackValue(unit)}</b><b>${rules.defenseValue(unit)}</b><b>${unit.movement}</b></span>
      <span class="status-stack">${statusMarkup(unit)}</span>
    </span>`;
  }

  function renderBoard(retreatAction) {
    const reachable = rules.reach(game, rules.unitById(game, selected));
    const zone = rules.enemyZone(game, game.turn);
    for (const cell of game.scenario.cells) {
      const hex = hexButtons.get(cell.id);
      const unit = rules.at(game, cell.id);
      const move = reachable.has(cell.id);
      const retreat = retreatAction?.paths.has(cell.id);
      const route = reachable.get(cell.id);
      hex.className = ['hex', (cell.col + 2 * cell.row) % 3 === 0 && 'alt', zone.has(cell.id) && 'zoned',
        cell.kind, cell.objective && 'objective', cell.exit && 'exit', move && 'move-option', retreat && 'retreat-option',
        unit && unit.id === targetId && 'target', unit && (unit.id === selected || unit === retreatAction?.unit) && 'selected',
        game.pending?.advance && !retreatAction && cell.id === game.pending.targetCell && 'advance-cell',
      ].filter(Boolean).join(' ');
      const description = [cell.id, terrain[cell.kind].name, cell.objective, cell.exit && '西侧突破口',
        unit && rules.unitName(unit), ...(unit ? unitStatuses(unit).map(([, label]) => label) : []),
        move && `可移动 (${route.cost} 点)`, retreat && '可撤退',
      ].filter(Boolean).join('，');
      hex.setAttribute('aria-label', description);
      hex.title = description;
      const features = [cell.kind === 'forest' && '<span class="terrain-icon forest-icon">♠</span>',
        cell.kind === 'mountain' && '<span class="terrain-icon mountain-icon">▲</span>',
        cell.objective && '<span class="objective-mark">◆</span>', cell.exit && '<span class="exit-mark">⇤</span>',
      ].filter(Boolean).join('');
      hex.innerHTML = `<span class="coord" aria-hidden="true">${cell.id}</span>
        <span class="hex-features${unit ? ' occupied' : ''}" aria-hidden="true">${features}</span>` +
        (unit ? counter(unit) : move || retreat ? `<span class="path-dot" aria-hidden="true">${route?.cost ?? ''}</span>` : '');
    }
  }

  function unitDetails(unit) {
    return `<div class="unit-details"><strong>${rules.unitName(unit)} · ${unit.position}</strong>
      <span class="detail-status">${statusMarkup(unit)}</span>
      <p class="detail-values">攻击 <strong>${rules.attackValue(unit)}</strong>　防御 <strong>${rules.defenseValue(unit)}</strong>　移动 <strong>${unit.movement}</strong></p></div>`;
  }

  function battleResult() {
    const battle = game.lastBattle;
    if (!battle) return '';
    return `<div class="last-result"><strong>掷出 ${battle.die} · ${battle.result}</strong> ${effects[battle.result]}
      <p class="detail-values">${battle.attack}:${battle.defense} → CRT ${battle.column}</p></div>`;
  }

  function attackControls(target) {
    const pool = rules.attackersFor(game, target);
    const forecast = rules.preview(game, target, attackIds);
    const { attack, defense, columnName, attackers, results, modifiers } = forecast;
    const contributions = attackers.map(unit => rules.attackValue(unit)).join(' + ');
    const list = pool.map(unit => `<label><input type="checkbox" id="pick-${unit.id}" data-attacker="${unit.id}"
      ${attackIds.includes(unit.id) ? 'checked' : ''}><span>${rules.designation(unit)} · ${unit.position}</span>
      <small>攻 ${rules.attackValue(unit)} ${rules.riverAt(game, unit.position, target.position) ? '<i class="legend-river" role="img" aria-label="跨河" title="跨河"></i>' : ''}${unit.entrenched ? statusMarkup(unit) : ''}</small></label>`).join('');
    const outcomes = results.map((result, index) => `<li data-result="${result}"><span class="die" aria-label="骰点 ${index + 1}">${index + 1}</span>
      <strong>${result}</strong><span>${effects[result]}</span></li>`).join('');
    const oddsNote = attackers.length ? `攻 ${contributions} = ${attack} · 守方防 ${target.defense} → ${defense}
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

  function placeCombatPreview() {
    if (combatPopover.hidden) return;
    const target = rules.unitById(game, targetId);
    const marker = target && hexButtons.get(target.position)?.querySelector('.counter');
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
    if (!target || game.pending || game.winner) {
      combatPopover.hidden = true;
      return;
    }
    const focusedId = combatPopover.contains(document.activeElement) ? document.activeElement.id : null;
    const scroll = popoverBody.scrollTop;
    popoverBody.innerHTML = attackControls(target);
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
      hint = unit ? '点亮起的格子移动，圆点数字是花费的移动力。' : '点己方算子，查看它能移动到哪里。';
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
    next.disabled = Boolean(game.pending);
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
    if (!button || game.winner) return;
    const id = button.dataset.cell;
    const unit = rules.at(game, id);
    if (game.pending) {
      if (!rules.retreat(game, id) && (!unit || !rules.advance(game, unit.id))) return;
    } else if (game.phase === 'move') {
      if (unit?.side === game.turn) selected = selected === unit.id ? null : unit.id;
      else if (!rules.move(game, selected, id)) selected = null;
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
    render();
  });

  combatPopover.addEventListener('change', event => {
    if (!event.target.dataset.attacker) return;
    toggleAttacker(event.target.dataset.attacker);
    render();
  });

  function controlClick(event) {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const target = rules.unitById(game, targetId);
    if (button.id === 'close-preview') {
      resetSelection();
      render();
      if (target) hexButtons.get(target.position)?.focus({ preventScroll: true });
      return;
    }
    if (button.id === 'dig') rules.dig(game, selected);
    else if (button.id === 'roll') {
      if (!rules.rollBattle(game, targetId, attackIds, 1 + Math.floor(Math.random() * 6))) return;
      resetSelection();
    } else if (button.id === 'skip-advance') rules.advance(game);
    else if (button.dataset.advance) rules.advance(game, button.dataset.advance);
    else return;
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
    if (!rules.nextPhase(game)) return;
    resetSelection();
    render();
  });

  function startScenario() {
    game = rules.newGame($('scenario').value);
    resetSelection();
    $('zoom').value = game.scenarioId === 'crossing' ? 'detail' : 'fit';
    buildBoard();
    render();
    const map = $('map-area');
    map.scrollLeft = Math.max(0, (map.scrollWidth - map.clientWidth) / 2);
    map.scrollTop = Math.max(0, (map.scrollHeight - map.clientHeight) / 2);
  }

  $('restart').addEventListener('click', startScenario);
  $('scenario').addEventListener('change', startScenario);
  $('zoom').addEventListener('change', () => {
    const map = $('map-area');
    const center = (map.scrollLeft + map.clientWidth / 2) / map.scrollWidth;
    const middle = (map.scrollTop + map.clientHeight / 2) / map.scrollHeight;
    applyZoom();
    map.scrollLeft = map.scrollWidth * center - map.clientWidth / 2;
    map.scrollTop = map.scrollHeight * middle - map.clientHeight / 2;
  });

  startScenario();
})();
