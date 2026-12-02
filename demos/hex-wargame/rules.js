(function (root) {
  'use strict';

  const { terrain, types, divisions, scenarios, edgeKey } = typeof module === 'object'
    ? require('./scenarios.js') : root.HexScenarios;
  const effects = {
    AE: '攻方全灭', AR: '攻方各退 1 格', DR1: '守方退 1 格并混乱',
    DR2: '守方退 2 格并混乱', DR3: '守方退 3 格并混乱',
    DR4: '守方退 4 格并混乱', DE: '守方消灭', EX: '双方各损 1 阶',
  };
  const names = { red: '红方', blue: '蓝方' };
  const neighbors = (game, id) => game.scenario.adjacent.get(id) || [];
  const riverAt = (game, a, b) => game.scenario.rivers.get(edgeKey(a, b));
  const opponent = side => side === 'red' ? 'blue' : 'red';
  const at = (game, id) => game.units.find(unit => unit.position === id);
  const unitById = (game, id) => game.units.find(unit => unit.id === id);
  const designation = unit => `第${unit.number}${types[unit.type].name}${unit.size}`;
  const unitName = unit => `${names[unit.side]}${designation(unit)}`;
  const rollD6 = () => 1 + Math.floor(Math.random() * 6);
  const strength = (unit, rating) => unit.steps === 1 ? Math.max(1, Math.floor(unit[rating] * 2 / 3)) : unit[rating];
  const attackValue = unit => unit.entrenched ? Math.floor(strength(unit, 'attack') / 2) : strength(unit, 'attack');
  const defenseValue = unit => strength(unit, 'defense') * (unit.entrenched ? 2 : 1);

  function newGame(scenarioId = 'crossing') {
    const scenario = scenarios[scenarioId];
    const game = {
      scenarioId, scenario, turn: 'red', round: 1, phase: 'move', scores: { red: 0, blue: 0 },
      winner: null, pending: null, lastBattle: null, log: ['第 1 轮 · 红方移动阶段'],
      destroyed: [],
      units: scenario.setup.map(([side, type, position, number, size, attack, defense, movement = types[type].movement]) => ({
        id: `${side}-${type}-${number}`, side, type, position, number, size,
        division: size === '师' ? number : divisions[side][type],
        attack: attack ?? types[type].attack, defense: defense ?? types[type].defense,
        movement, remainingMovement: movement, moved: false, acted: false,
        entrenched: false, disrupted: false, defended: false, steps: 2, outOfSupplyTurns: 0,
      })),
    };
    checkTurnSupply(game);
    return game;
  }

  function enemyZone(game, side) {
    const zone = new Set();
    for (const unit of game.units) {
      if (unit.side !== side) for (const id of neighbors(game, unit.position)) zone.add(id);
    }
    return zone;
  }

  function isOpen(game, id) {
    return passable(game, id) && !at(game, id);
  }

  function passable(game, id) {
    const cell = game.scenario.cellMap.get(id);
    return Boolean(cell && terrain[cell.kind].cost < Infinity);
  }

  function entryCost(game, from, to) {
    const river = riverAt(game, from, to);
    const ground = terrain[game.scenario.cellMap.get(to).kind].cost;
    const road = game.scenario.roadEdges.has(edgeKey(from, to));
    return (road && ground < Infinity ? 1 : ground) + (river && !river.bridge ? 1 : 0);
  }

  function supplyNetwork(game, side) {
    const zone = enemyZone(game, side);
    const enemies = new Set(game.units.filter(unit => unit.side !== side).map(unit => unit.position));
    const usable = id => passable(game, id) && !zone.has(id) && !enemies.has(id) && game.scenario.depots[id] !== opponent(side);
    const canTrace = (from, to) => {
      const river = riverAt(game, from, to);
      return usable(to) && (!river || river.bridge);
    };
    const depots = game.scenario.cells.filter(cell => cell.depot === side && usable(cell.id)).map(cell => cell.id);
    const road = new Set(depots);
    const roadParent = new Map(depots.map(id => [id, null]));
    const edges = new Set();
    for (const from of road) {
      for (const to of neighbors(game, from)) {
        const edge = edgeKey(from, to);
        if (!game.scenario.roadEdges.has(edge) || !canTrace(from, to)) continue;
        edges.add(edge);
        if (road.has(to)) continue;
        road.add(to);
        roadParent.set(to, from);
      }
    }

    const radius = 3;
    const fieldCost = new Map(depots.map(id => [id, 0]));
    const fieldParent = new Map(depots.map(id => [id, null]));
    const queue = [...fieldCost];
    for (const [from, cost] of queue) {
      if (fieldCost.get(from) !== cost) continue;
      for (const to of neighbors(game, from)) {
        if (!canTrace(from, to)) continue;
        // Expand outward, but price the route in the opposite direction, back to the depot.
        const next = cost + (cost === 0 ? 1 : entryCost(game, to, from));
        if (next > radius || next >= (fieldCost.get(to) ?? Infinity)) continue;
        fieldCost.set(to, next);
        fieldParent.set(to, from);
        queue.push([to, next]);
      }
    }
    return { depots, road, edges, roadParent, fieldParent, fieldCost, radius, supplied: new Set([...road, ...fieldCost.keys()]) };
  }

  function supplyPath(network, position) {
    const parents = network.roadParent.has(position) ? network.roadParent : network.fieldParent;
    if (!parents.has(position)) return [];
    const path = [];
    for (let id = position; id !== null; id = parents.get(id)) path.push(id);
    return path;
  }

  function checkTurnSupply(game) {
    const network = supplyNetwork(game, game.turn);
    for (const unit of game.units.filter(unit => unit.side === game.turn)) {
      if (network.supplied.has(unit.position)) {
        if (unit.outOfSupplyTurns) game.log.push(`${unitName(unit)}恢复补给`);
        unit.outOfSupplyTurns = 0;
        continue;
      }
      unit.outOfSupplyTurns++;
      if (unit.outOfSupplyTurns >= 3) loseStep(game, unit, `连续断补给 ${unit.outOfSupplyTurns} 回合`);
    }
    checkElimination(game);
  }

  function reinforce(game, roll) {
    const network = supplyNetwork(game, game.turn);
    let attempts = network.depots.length;
    for (const unit of game.units) {
      if (!attempts) break;
      if (unit.side !== game.turn || unit.steps !== 1 || !network.supplied.has(unit.position)) continue;
      attempts--;
      const die = roll();
      if (die <= 3) unit.steps = 2;
      game.log.push(`${unitName(unit)}补员 · 掷出 ${die} · ${die <= 3 ? '恢复满员' : '未成功'}`);
    }
    for (const unit of [...game.destroyed]) {
      if (!attempts) break;
      if (unit.side !== game.turn) continue;
      const destination = network.depots.find(id => isOpen(game, id));
      if (!destination) break;
      attempts--;
      const die = roll();
      if (die === 1) {
        game.destroyed = game.destroyed.filter(other => other !== unit);
        Object.assign(unit, { position: destination, steps: 1, outOfSupplyTurns: 0, remainingMovement: unit.movement,
          moved: false, acted: false, disrupted: false, entrenched: false, defended: false });
        game.units.push(unit);
      }
      game.log.push(`${unitName(unit)}重建 · 掷出 ${die} · ${die === 1 ? `以减员状态在 ${destination} 返回` : '未成功'}`);
    }
  }

  function reach(game, unit) {
    if (!unit || game.phase !== 'move' || game.pending || game.winner ||
      unit.side !== game.turn || unit.remainingMovement <= 0 || unit.disrupted) return new Map();
    const zone = enemyZone(game, unit.side);
    const paths = new Map();
    const queue = [{ path: [unit.position], cost: 0 }];
    while (queue.length) {
      queue.sort((a, b) => b.cost - a.cost);
      const current = queue.pop();
      const end = current.path.at(-1);
      const start = current.cost === 0;
      if (!start && paths.has(end)) continue;
      if (!start) paths.set(end, current);
      if (current.cost >= unit.remainingMovement || (!start && zone.has(end))) continue;
      for (const id of neighbors(game, end)) {
        if (!isOpen(game, id) || paths.has(id) || (start && zone.has(end) && zone.has(id))) continue;
        const cost = current.cost + entryCost(game, end, id);
        if (cost <= unit.remainingMovement) queue.push({ path: [...current.path, id], cost });
      }
    }
    return paths;
  }

  function relocate(unit, destination) {
    unit.position = destination;
    unit.entrenched = false;
  }

  function move(game, id, destination) {
    const unit = unitById(game, id);
    const route = reach(game, unit).get(destination);
    if (!route) return false;
    relocate(unit, destination);
    unit.moved = true;
    const stopped = enemyZone(game, unit.side).has(destination);
    unit.remainingMovement = stopped ? 0 : unit.remainingMovement - route.cost;
    game.log.push(`${unitName(unit)}移动 (${route.cost} 点) · ${route.path.join(' → ')} · ${stopped ? '进入敌方控制区，停止移动' : `剩余 ${unit.remainingMovement} 点`}`);
    if (unit.side === 'blue' && game.scenario.exits.includes(destination)) finish(game, 'blue', '抵达西侧突破口');
    return true;
  }

  function canDig(game, unit) {
    return Boolean(unit && game.phase === 'combat' && !game.pending && !game.winner &&
      unit.side === game.turn && !unit.moved && !unit.acted && !unit.disrupted && !unit.entrenched);
  }

  function dig(game, id) {
    const unit = unitById(game, id);
    if (!canDig(game, unit)) return false;
    unit.entrenched = unit.acted = true;
    game.log.push(`${unitName(unit)}在 ${unit.position} 挖壕 · 攻 ${attackValue(unit)} / 防 ${defenseValue(unit)}`);
    return true;
  }

  function attackersFor(game, target) {
    if (!target || game.phase !== 'combat' || game.pending || game.winner || target.side === game.turn ||
      (game.scenarioId === 'crossing' && target.defended)) return [];
    return game.units.filter(unit => unit.side === game.turn && !unit.acted && !unit.disrupted &&
      neighbors(game, target.position).includes(unit.position));
  }

  function preview(game, target, attackIds) {
    const pool = attackersFor(game, target);
    const attackers = pool.filter(unit => attackIds.includes(unit.id));
    const attack = attackers.reduce((sum, unit) => sum + attackValue(unit), 0);
    const allAcross = Boolean(attackers.length && attackers.every(unit => riverAt(game, unit.position, target.position)));
    const ground = target && terrain[game.scenario.cellMap.get(target.position).kind];
    const baseDefense = target ? strength(target, 'defense') : 0;
    const defense = target ? Math.max(baseDefense + (ground.bonus || 0),
      baseDefense * (ground.doubled || allAcross || target.entrenched ? 2 : 1)) : 0;
    const ratio = defense ? attack / defense : 0;
    const column = game.scenario.odds.findLastIndex(value => ratio >= value);
    const modifiers = [allAcross && '全员跨河 ×2', ground?.doubled && '山地 ×2',
      ground?.bonus && `森林 +${ground.bonus}`, target?.entrenched && '堑壕 ×2'].filter(Boolean);
    return { attackers, attack, defense, baseDefense, ratio, column, modifiers,
      columnName: column < 0 ? null : game.scenario.columns[column].label,
      results: column < 0 ? [] : game.scenario.crt.map(row => row[column]) };
  }

  function remove(game, unit, reason) {
    unit.steps = 0;
    game.units = game.units.filter(other => other !== unit);
    game.destroyed.push(unit);
    game.log.push(`${unitName(unit)} · ${reason}`);
  }

  function loseStep(game, unit, reason) {
    unit.steps--;
    if (unit.steps === 0) remove(game, unit, `${reason} · 消灭`);
    else game.log.push(`${unitName(unit)} · ${reason} · 减员`);
    return unit.steps > 0;
  }

  function battleLosses(result, die) {
    return { attacker: result === 'EX' || result === 'AR' && die <= 2,
      defender: result === 'EX' || result === 'DR3' || result === 'DR4' };
  }

  function resultText(result, die) {
    const losses = battleLosses(result, die);
    if (result === 'EX') return effects[result];
    return `${effects[result]}${losses.attacker ? '，攻方损 1 阶' : ''}${losses.defender ? '，守方损 1 阶' : ''}`;
  }

  function retreatPaths(game, unit, steps) {
    const zone = enemyZone(game, unit.side);
    const paths = new Map();
    const extensions = [];
    function visit(path) {
      const end = path.at(-1);
      if (path.length === steps + 1) {
        if (!at(game, end) && !paths.has(end)) paths.set(end, path);
        else if (at(game, end)) extensions.push(path);
        return;
      }
      for (const next of neighbors(game, end)) {
        if (!passable(game, next) || zone.has(next) || path.includes(next)) continue;
        const occupant = at(game, next);
        if (!occupant || occupant.side === unit.side && game.scenarioId === 'crossing') visit([...path, next]);
      }
    }
    visit([unit.position]);
    if (!paths.size) for (const path of extensions) {
      for (const next of neighbors(game, path.at(-1))) {
        if (isOpen(game, next) && !zone.has(next) && !path.includes(next)) paths.set(next, [...path, next]);
      }
    }
    return paths;
  }

  function checkElimination(game) {
    const red = game.units.some(unit => unit.side === 'red');
    const blue = game.units.some(unit => unit.side === 'blue');
    if (!red || !blue) finish(game, red ? 'red' : blue ? 'blue' : 'draw', '消灭对方全部算子');
  }

  function finish(game, winner, reason) {
    game.winner = winner;
    game.log.push(`${winner === 'draw' ? '平局' : `${names[winner]}获胜`} · ${reason}`);
  }

  function settle(game) {
    const pending = game.pending;
    while (pending.retreatIds.length) {
      const unit = unitById(game, pending.retreatIds[0]);
      if (retreatPaths(game, unit, pending.steps).size) return;
      remove(game, unit, '无完整退路，移除');
      pending.retreatIds.shift();
    }
    checkElimination(game);
    if (pending.advance && !game.winner) return;
    game.pending = null;
  }

  function rollBattle(game, targetId, attackIds, die) {
    const target = unitById(game, targetId);
    const attack = preview(game, target, attackIds);
    if (attack.column < 0 || !Number.isInteger(die) || die < 1 || die > 6) return false;
    const result = attack.results[die - 1];
    const targetCell = target.position;
    attack.attackers.forEach(unit => { unit.acted = true; });
    target.defended = true;
    const text = resultText(result, die);
    game.lastBattle = { die, result, text, targetCell, column: attack.columnName, attack: attack.attack, defense: attack.defense };
    game.log.push(`进攻 ${targetCell} · ${attack.attack}:${attack.defense} → ${attack.columnName} · 掷出 ${die} · ${result} ${text}`);
    const losses = battleLosses(result, die);
    if (losses.attacker) {
      const lead = attack.attackers.reduce((strongest, unit) => attackValue(unit) > attackValue(strongest) ? unit : strongest);
      loseStep(game, lead, '战斗损失 1 阶');
    }
    if (losses.defender) loseStep(game, target, '战斗损失 1 阶');
    const participants = attack.attackers.filter(unit => unit.steps > 0).map(unit => unit.id);
    const pending = { retreatIds: [], steps: 0, advance: false, targetCell, participants };
    game.pending = pending;
    if (result === 'AE') attack.attackers.forEach(unit => remove(game, unit, '攻方全灭'));
    if (result === 'AR') {
      pending.retreatIds = [...participants];
      pending.steps = 1;
    }
    if (result === 'DE') {
      remove(game, target, '守方消灭');
      pending.advance = true;
    }
    if (result.startsWith('DR')) {
      if (target.steps > 0) pending.retreatIds = [target.id];
      pending.steps = Number(result.slice(2));
      pending.advance = true;
    }
    if (result === 'EX' && target.steps === 0 && participants.length) pending.advance = true;
    settle(game);
    return true;
  }

  function currentRetreat(game) {
    const pending = game.pending;
    if (!pending?.retreatIds.length) return null;
    const unit = unitById(game, pending.retreatIds[0]);
    return { unit, steps: pending.steps, paths: retreatPaths(game, unit, pending.steps) };
  }

  function retreat(game, destination) {
    const action = currentRetreat(game);
    const path = action?.paths.get(destination);
    if (!path) return false;
    const unit = action.unit;
    relocate(unit, destination);
    if (unit.side !== game.turn) unit.disrupted = true;
    game.log.push(`${unitName(unit)}撤退 · ${path.join(' → ')}${unit.side !== game.turn ? ' · 混乱' : ''}`);
    game.pending.retreatIds.shift();
    settle(game);
    return true;
  }

  function advance(game, id = null) {
    const pending = game.pending;
    if (!pending?.advance || pending.retreatIds.length) return false;
    if (id !== null) {
      const unit = unitById(game, id);
      if (!unit || !pending.participants.includes(id) || !isOpen(game, pending.targetCell) ||
        !neighbors(game, unit.position).includes(pending.targetCell)) return false;
      relocate(unit, pending.targetCell);
      game.log.push(`${unitName(unit)}推进到 ${pending.targetCell}`);
      if (unit.side === 'blue' && game.scenario.exits.includes(unit.position)) {
        game.pending = null;
        finish(game, 'blue', '抵达西侧突破口');
        return true;
      }
    } else {
      game.log.push('攻方跳过战后推进');
    }
    pending.advance = false;
    settle(game);
    return true;
  }

  function nextPhase(game, roll = rollD6) {
    if (game.winner || game.pending) return false;
    if (game.phase === 'move') {
      game.phase = 'combat';
      game.log.push(`${names[game.turn]}进入战斗阶段`);
      return true;
    }
    reinforce(game, roll);
    for (const unit of game.units.filter(unit => unit.side === game.turn)) {
      if (unit.disrupted) game.log.push(`${unitName(unit)}结束混乱`);
      unit.disrupted = unit.acted = unit.moved = false;
      unit.remainingMovement = unit.movement;
    }
    if (game.turn === 'blue' && game.round === game.scenario.rounds) {
      if (game.scenarioId === 'crossing') {
        const held = Object.keys(game.scenario.objectives).find(id => at(game, id)?.side === 'red');
        finish(game, held ? 'red' : 'blue', held ? `战役结束，占据${game.scenario.objectives[held]}` : '战役结束，红方未占领任一目标');
        return true;
      }
      const { red, blue } = game.scores;
      finish(game, red === blue ? 'draw' : red > blue ? 'red' : 'blue', `第 ${game.scenario.rounds} 轮结束`);
      return true;
    }
    game.turn = opponent(game.turn);
    if (game.turn === 'red') game.round++;
    game.phase = 'move';
    game.units.forEach(unit => { unit.defended = false; });
    game.lastBattle = null;
    game.log.push(`第 ${game.round} 轮 · ${names[game.turn]}移动阶段`);
    checkTurnSupply(game);
    if (game.winner) return true;
    if (game.scenarioId === 'skirmish' && at(game, 'E4')?.side === game.turn) {
      game.scores[game.turn]++;
      game.log.push(`${names[game.turn]}占据 E4，获得 1 分`);
      if (game.scores[game.turn] === 3) finish(game, game.turn, '先取得 3 分');
    }
    return true;
  }

  const rules = { terrain, scenarios, effects, names, types, neighbors, riverAt, entryCost, at, unitById, unitName, designation,
    attackValue, defenseValue, newGame, enemyZone, reach, move, canDig, dig, attackersFor, preview,
    rollD6, resultText, supplyNetwork, supplyPath, rollBattle, currentRetreat, retreat, advance, nextPhase };
  if (typeof module === 'object') module.exports = rules;
  else root.HexRules = rules;
})(globalThis);
