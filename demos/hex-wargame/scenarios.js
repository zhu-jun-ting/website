(function (root) {
  'use strict';

  const terrain = {
    plain: { name: '平地', cost: 1 },
    forest: { name: '森林', cost: 2, bonus: 1 },
    mountain: { name: '山地', cost: 3, doubled: true },
    blocked: { name: '峭壁', cost: Infinity },
  };
  const types = {
    infantry: { name: '步兵', attack: 3, defense: 3, movement: 2 },
    mobile: { name: '摩托化', attack: 5, defense: 2, movement: 3 },
    armor: { name: '装甲' },
  };
  const divisions = {
    red: { infantry: 1, mobile: 2, armor: 2 },
    blue: { infantry: 4, mobile: 6, armor: 6 },
  };
  const edgeKey = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;
  const distance = (a, b) => {
    const q = a.q - b.q;
    const r = a.r - b.r;
    return Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
  };

  function buildScenario(config) {
    const { width, height, riverBank, bridges, forests, mountains, cliffs, objectives, exits = [], depots, roads } = config;
    const cells = Array.from({ length: width * height }, (_, index) => {
      const col = index % width;
      const row = Math.floor(index / width);
      const id = `${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[col]}${row + 1}`;
      const kind = cliffs.includes(id) ? 'blocked' : mountains.includes(id) ? 'mountain' : forests.includes(id) ? 'forest' : 'plain';
      return { id, col, row, q: col, r: row - Math.floor(col / 2), kind,
        objective: objectives[id] || null, depot: depots[id] || null, exit: exits.includes(id) };
    });
    const cellMap = new Map(cells.map(cell => [cell.id, cell]));
    const adjacent = new Map(cells.map(cell => [cell.id, cells.filter(other => distance(cell, other) === 1).map(other => other.id)]));
    const rivers = new Map();
    for (const a of cells) {
      for (const near of adjacent.get(a.id)) {
        const b = cellMap.get(near);
        if (a.id >= b.id || (a.col < riverBank[a.row]) === (b.col < riverBank[b.row])) continue;
        const key = edgeKey(a.id, b.id);
        rivers.set(key, { a, b, bridge: bridges.includes(key) });
      }
    }
    const roadEdges = new Map();
    for (const route of roads) {
      for (let index = 1; index < route.length; index++) {
        const [from, to] = route.slice(index - 1, index + 1);
        if (!adjacent.get(from)?.includes(to)) throw new Error(`Invalid road connection: ${from}–${to}`);
        roadEdges.set(edgeKey(from, to), [cellMap.get(from), cellMap.get(to)]);
      }
    }
    return { ...config, cells, cellMap, adjacent, rivers, roadEdges, exits, odds: config.columns.map(col => col.value) };
  }

  const baseColumns = [
    { label: '1:2', value: 0.5 }, { label: '1:1', value: 1 }, { label: '2:1', value: 2 }, { label: '3:1', value: 3 },
  ];
  const scenarios = {
    crossing: buildScenario({
      name: '曲河阵线', width: 17, height: 11, rounds: 4, riverBank: [8, 8, 8, 9, 9, 9, 8, 8, 9, 9, 9],
      bridges: [edgeKey('H3', 'I3'), edgeKey('I6', 'J6'), edgeKey('I10', 'J10')],
      depots: { E3: 'red', E9: 'red', L5: 'blue', O10: 'blue' },
      roads: [
        'A3 B3 C3 D3 E3 F3 G3 H3 I3 J3 K3 L3 M3 N3 O3 P3 Q3'.split(' '),
        'A6 B6 C6 D6 E6 F6 G6 H6 I6 J6 K6 L6 M6 N6 O6 P6 Q6'.split(' '),
        'A10 B10 C10 D10 E10 F10 G10 H10 I10 J10 K10 L10 M10 N10 O10 P10 Q10'.split(' '),
        'E3 E4 E5 E6 E7 E8 E9 E10'.split(' '), 'L3 L4 L5 L6 L7 L8 L9 L10'.split(' '),
        'M6 M7 M8 M9 M10'.split(' '), 'O6 O7 O8 O9 O10'.split(' '),
      ],
      forests: ['D2','E2','F2','D3','E3','F3','E4','C8','D8','D9','E8','G10','H10','K2','L2','M2','K3','L3','N9','O9','N10','O10'],
      mountains: ['F5','G5','F6','G6','H6','F7','G7','L7','M7','L8','M8','N8','M9','N7'],
      cliffs: ['G1','H1','F11','G11','L11','M11'], objectives: { L5: '石桥镇', M8: '白岭高地' }, exits: ['A5', 'A6', 'A7'],
      columns: [...baseColumns, { label: '4:1', value: 4 }, { label: '5:1', value: 5 }, { label: '6:1+', value: 6 }],
      crt: [
        ['AE', 'AR', 'AR', 'AR',  'DR1', 'DR2', 'DR4'],
        ['AR', 'AR', 'EX', 'DR1', 'DR2', 'DR3', 'DE'],
        ['AR', 'EX', 'DR1','DR2', 'DR3', 'DR4', 'DE'],
        ['AR', 'DR1','DR2','DR3', 'DR4', 'DE',  'DE'],
        ['AR', 'DR2','DR3','DR4', 'DE',  'DE',  'DE'],
        ['DR1','DR3','DR4','DE',  'DE',  'DE',  'DE'],
      ],
      setup: [
        ['red','infantry','E3', 11,'团',3,4,4], ['red','infantry','G3', 12,'团',3,4,4],
        ['red','infantry','F7', 13,'团',3,4,4], ['red','infantry','F9', 14,'团',3,4,4],
        ['red','infantry','D5', 1,'师',5,5,4], ['red','mobile','G4', 21,'团',4,3,6],
        ['red','mobile','C6', 22,'团',4,3,6], ['red','mobile','H8', 23,'团',4,3,6],
        ['red','armor','E9', 31,'旅',5,4,6], ['red','armor','H5', 32,'旅',6,4,6],
        ['red','armor','E6', 2,'师',7,5,6], ['red','armor','D10', 33,'旅',5,4,6],
        ['blue','infantry','J3', 41,'团',3,4,4], ['blue','infantry','J5', 42,'团',3,4,4],
        ['blue','infantry','L5', 43,'团',3,4,4], ['blue','infantry','M8', 44,'团',3,4,4],
        ['blue','infantry','N6', 4,'师',5,5,4], ['blue','infantry','K9', 45,'团',3,4,4],
        ['blue','mobile','J7', 51,'团',4,3,6], ['blue','mobile','K10', 52,'团',4,3,6],
        ['blue','mobile','N9', 53,'团',4,3,6], ['blue','armor','K4', 61,'旅',5,4,6],
        ['blue','armor','M6', 62,'旅',5,4,6], ['blue','armor','O7', 6,'师',7,5,6],
      ],
    }),
    skirmish: buildScenario({
      name: '中央争夺', width: 9, height: 7, rounds: 6, riverBank: [6, 6, 5, 5, 5, 6, 6],
      bridges: [edgeKey('E4', 'F4')], forests: ['B3','C4','G4','H4','D6','G7'],
      depots: { C3: 'red', C5: 'red', G3: 'blue', G5: 'blue' },
      roads: ['A4 B4 C4 D4 E4 F4 G4 H4 I4'.split(' '), ['C3','C4','C5'], ['G3','G4','G5'], ['A4','A5','B5']],
      mountains: ['D2','F2','F6'], cliffs: ['A2','I2','C2','G2','C6','G6','A6','I6'],
      objectives: { E4: '中央计分点' }, columns: [...baseColumns, { label: '4:1+', value: 4 }],
      crt: [
        ['AE','AR','AR','AR','DR1'], ['AR','AR','EX','DR1','DR1'], ['AR','EX','DR1','DR1','DR2'],
        ['AR','DR1','DR1','DR2','DR2'], ['AR','DR1','DR2','DR2','DE'], ['DR1','DR2','DR2','DE','DE'],
      ],
      setup: [
        ['red','infantry','C3',11,'团'], ['red','infantry','C5',12,'团'],
        ['red','mobile','B2',21,'团'], ['red','mobile','B5',22,'团'],
        ['blue','infantry','G3',41,'团'], ['blue','infantry','G5',42,'团'],
        ['blue','mobile','H2',51,'团'], ['blue','mobile','H5',52,'团'],
      ],
    }),
  };

  const data = { terrain, types, divisions, scenarios, edgeKey };
  if (typeof module === 'object') module.exports = data;
  else root.HexScenarios = data;
})(globalThis);
