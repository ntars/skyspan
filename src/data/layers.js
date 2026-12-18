// 图层定义与状态管理：所有信息可独立隐藏/筛选，默认精简
export const LAYERS = [
  // 宇宙场景
  { id:'stars',      name:'背景星空',     group:'宇宙场景', default:true  },
  { id:'planets',    name:'行星',         group:'宇宙场景', default:true  },
  { id:'dwarfs',     name:'矮行星',       group:'宇宙场景', default:true  },
  { id:'minor',      name:'命名小行星',   group:'宇宙场景', default:false },
  { id:'comets',     name:'彗星',         group:'宇宙场景', default:false },
  { id:'orbits',     name:'天体轨道',     group:'宇宙场景', default:true  },
  { id:'moons',      name:'卫星',         group:'宇宙场景', default:false },
  { id:'moonOrbits', name:'卫星轨道',     group:'宇宙场景', default:false },
  { id:'asteroids',  name:'小行星带',     group:'宇宙场景', default:false },
  { id:'kuiper',     name:'柯伊伯带',     group:'宇宙场景', default:false },
  { id:'bodyLabels', name:'天体标注',     group:'宇宙场景', default:true  },

  // 地球地表
  { id:'coast',      name:'海岸线',       group:'地球地表', default:true  },
  { id:'rivers',     name:'河流水系',     group:'地球地表', default:true  },
  { id:'ice',        name:'冰川冰盖',     group:'地球地表', default:true  },
  { id:'roads',      name:'公路网络',     group:'地球地表', default:true  },
  { id:'urban',      name:'城市建成区',   group:'地球地表', default:true  },
  { id:'graticule',  name:'经纬网',       group:'地球地表', default:true  },
  { id:'elevation',  name:'海拔高度',     group:'地球地表', default:false },
  { id:'dayNight',   name:'昼夜晨昏线',   group:'地球地表', default:true  },
  { id:'cities',     name:'城市',         group:'地球地表', default:false },
  { id:'places',     name:'地理名称',     group:'地球地表', default:false },
  { id:'clouds',     name:'云层效果',     group:'地球地表', default:true  },

  // 界面元素
  { id:'uiBrand',    name:'品牌标题',     group:'界面元素', default:true  },
  { id:'uiHud',      name:'尺度仪表',     group:'界面元素', default:true  },
  { id:'uiInfo',     name:'信息卡片',     group:'界面元素', default:true  },
  { id:'uiTime',     name:'时间轴',       group:'界面元素', default:true  },
  { id:'uiLevels',   name:'层级导航',     group:'界面元素', default:true  },
  { id:'uiHelp',     name:'操作帮助',     group:'界面元素', default:true  }
];

export const LAYER_GROUPS = [...new Set(LAYERS.map(l => l.group))];
export const DEFAULT_LAYERS = Object.fromEntries(LAYERS.map(l => [l.id, l.default]));

export class LayerManager {
  constructor(onChange) {
    this.state = { ...DEFAULT_LAYERS };
    this.onChange = onChange;
  }
  get(id) { return !!this.state[id]; }
  set(id, on, silent = false) {
    if (!(id in this.state)) return;
    this.state[id] = !!on;
    if (!silent) this.onChange && this.onChange(id, !!on);
  }
  toggle(id) { this.set(id, !this.state[id]); }
  reset() {
    for (const l of LAYERS) this.set(l.id, l.default);
  }
  all(on) {
    for (const l of LAYERS) this.set(l.id, on);
  }
  snapshot() { return { ...this.state }; }
}
