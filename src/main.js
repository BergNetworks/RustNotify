const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { getVersion } = window.__TAURI__.app;

const ENTITY_ICON = { 1: "🔌", 2: "🚨", 3: "📦" };
const ENTITY_LABEL = { 1: "Smart Switch", 2: "Smart Alarm", 3: "Storage Monitor" };

const state = {
  servers: new Map(),
  activeServerId: null,
  items: new Map(),
  gameFolder: null,
  detectedGameFolder: null,
  iconCache: new Map(),
  confirmBeforeExit: true,
  closeToTray: false,
  pendingUpdate: null,
  checkPrereleaseUpdates: true,
  showMonumentImages: true,
  avatarCache: new Map(),
  steamProfileCache: new Map(),
  activeServerTab: "overview",
  mapZoom: 1,
  mapPanX: 0,
  mapPanY: 0,
  mapDrag: null,

  mapSettings: {
    grid_color: null,
    grid_text_color: null,
    monument_text_color: null,
    monument_dot_color: null,
    train_tunnel_color: null,
    monument_colors: {},
    show_team: true,
    show_grid: true,
    show_monuments: true,
    show_train_tunnels: true,
  },
  serverStatusInterval: null,
  serverOrder: [],
  streamerMode: false,
  streamerAliasMap: new Map(),
  notificationSettings: {
    server_paired: true,
    entity_paired: true,
    alarms: true,
    team_death: true,
    storage_threshold: true,
  },
  deathHistoryLimit: 20,

  thresholdAlertRuntime: new Map(),
  addingPin: false,
  uiDensity: "normal",
  iconFit: "cover",
};

const DENSITY_SCALE = { compact: 0.7, normal: 1, spacious: 1.3 };

const SERVER_STATUS_POLL_MS = 15000;

const MAP_MIN_ZOOM = 1;
const MAP_MAX_ZOOM = 6;
const MAP_GRID_CELL_SIZE = 150;

const MONUMENT_KEYWORDS = [
  ["arctic_base", "Arctic Research Base"],
  ["abandoned_military", "Abandoned Military Base"],
  ["airfield", "Airfield"],
  ["apartment", "Apartment Complex"],
  ["bandit_camp", "Bandit Camp"],
  ["small_fishing_village", "Small Fishing Village"],
  ["large_fishing_village", "Large Fishing Village"],
  ["fishing_village", "Fishing Village"],
  ["excavator", "Giant Excavator Pit"],
  ["ferry_terminal", "Ferry Terminal"],
  ["gas_station", "Oxum's Gas Station"],
  ["harbor", "Harbor"],
  ["junkyard", "Junkyard"],
  ["large_barn", "Large Barn"],
  ["launch_site", "Launch Site"],
  ["lighthouse", "Lighthouse"],
  ["military_tunnel", "Military Tunnels"],
  ["mining_outpost", "Mining Outpost"],
  ["missile_silo", "Nuclear Missile Silo"],
  ["nuclear_silo", "Nuclear Missile Silo"],
  ["hqm_quarry", "HQM Quarry"],
  ["quarry_hqm", "HQM Quarry"],
  ["stone_quarry", "Stone Quarry"],
  ["quarry_stone", "Stone Quarry"],
  ["sulfur_quarry", "Sulfur Quarry"],
  ["quarry_sulfur", "Sulfur Quarry"],
  ["small_oil_rig", "Small Oil Rig"],
  ["oil_rig_small", "Small Oil Rig"],
  ["large_oil_rig", "Large Oil Rig"],
  ["oil_rig", "Oil Rig"],
  ["oilrig", "Oil Rig"],
  ["outpost", "Outpost"],
  ["power_plant", "Power Plant"],
  ["powerplant", "Power Plant"],
  ["ranch", "The Ranch"],
  ["stables", "Stables"],
  ["satellite_dish", "Satellite Dish"],
  ["sewer", "Sewer Branch"],
  ["sphere_tank", "The Dome"],
  ["dome", "The Dome"],
  ["supermarket", "Supermarket"],
  ["swamp", "Swamp"],
  ["trainyard", "Train Yard"],
  ["train_yard", "Train Yard"],
  ["underwater_lab", "Underwater Lab"],
  ["warehouse", "Warehouse"],
  ["water_treatment", "Water Treatment Plant"],
  ["water_well", "Water Well"],
  ["cave", "Cave"],
];

const MAP_MARKER_META = {
  2: { icon: "💥", cls: "type-explosion", label: "Explosion" },
  3: { icon: "🛒", cls: "type-vendingmachine", label: "Vending Machine" },
  4: { icon: "🚁", cls: "type-ch47", label: "Chinook" },
  5: { icon: "🚢", cls: "type-cargoship", label: "Cargo Ship" },
  6: { icon: "📦", cls: "type-crate", label: "Locked Crate" },
  8: { icon: "🚁", cls: "type-patrolhelicopter", label: "Patrol Helicopter" },
  9: { icon: "🚐", cls: "type-travelingvendor", label: "Traveling Vendor" },
};

const THEME_VARS = ["--accent", "--accent-hover", "--bg", "--bg-elevated", "--bg-card", "--border", "--text", "--text-dim"];

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function hexToHsl(hex) {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return { h: 0, s: 0, l: 0 };
  const r = parseInt(m[1], 16) / 255;
  const g = parseInt(m[2], 16) / 255;
  const b = parseInt(m[3], 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = d / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case r:
        h = ((g - b) / d) % 6;
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: s * 100, l: l * 100 };
}

function hslToHex(h, s, l) {
  s = clamp(s, 0, 100) / 100;
  l = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function getDefaultAccentHex() {
  return getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
}

function applyAccentTheme(hex) {
  const { h, s, l } = hexToHsl(hex);
  const bgSat = clamp(s * 0.4, 10, 32);
  const root = document.documentElement.style;
  root.setProperty("--accent", hex);
  root.setProperty("--accent-hover", hslToHex(h, clamp(s, 25, 100), clamp(l + 9, 15, 92)));
  root.setProperty("--bg", hslToHex(h, bgSat, 8));
  root.setProperty("--bg-elevated", hslToHex(h, bgSat, 11));
  root.setProperty("--bg-card", hslToHex(h, bgSat, 15));
  root.setProperty("--border", hslToHex(h, bgSat, 21));
  root.setProperty("--text", hslToHex(h, 14, 91));
  root.setProperty("--text-dim", hslToHex(h, 11, 63));
}

function resetAccentTheme() {
  const root = document.documentElement.style;
  THEME_VARS.forEach((v) => root.removeProperty(v));
}

function applyUiDensity(density) {
  const scale = DENSITY_SCALE[density] ?? 1;
  document.documentElement.style.setProperty("--density-scale", scale);
  document.querySelectorAll("#ui-density-controls .segmented-option").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.density === density);
  });
}

function applyIconFit(fit) {
  document.documentElement.style.setProperty("--icon-fit", fit);
  document.querySelectorAll("#icon-fit-controls .segmented-option").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.fit === fit);
  });
}

const MAP_SETTINGS_VARS = {
  grid_color: "--map-grid-color",
  grid_text_color: "--map-grid-text-color",
  monument_text_color: "--map-monument-text-color",
  monument_dot_color: "--map-monument-dot-color",
  train_tunnel_color: "--map-train-tunnel-color",
};

const DEFAULT_MAP_COLORS = {
  grid_color: "#ffffff",
  grid_text_color: "#ffffff",
  monument_text_color: "#f2d98a",
  monument_dot_color: "#f2d98a",
  train_tunnel_color: "#6ec6ff",
};

const MAP_COLOR_INPUTS = [
  ["map-grid-color-input", "grid_color"],
  ["map-grid-text-color-input", "grid_text_color"],
  ["map-monument-text-color-input", "monument_text_color"],
  ["map-monument-dot-color-input", "monument_dot_color"],
  ["map-train-tunnel-color-input", "train_tunnel_color"],
];

const NOTIF_SETTINGS_INPUTS = [
  ["notif-server-paired-checkbox", "server_paired"],
  ["notif-entity-paired-checkbox", "entity_paired"],
  ["notif-alarms-checkbox", "alarms"],
  ["notif-team-death-checkbox", "team_death"],
  ["notif-storage-threshold-checkbox", "storage_threshold"],
];

const MONUMENT_INFO = {
  "Launch Site": {
    keycards: ["green", "red"],
    hostile:
      "8 Scientists patrol the compound, clustered around the launch building's entrances and roaming the industrial yard, plus a Bradley APC that loops the perimeter road and will engage on sight.",
    radiation: {
      level: "high",
      protection:
        "About 11% at the perimeter, about 25% in the main building -- but the launch building's upper-level rooms hit radiation level 52, exceeding even a full Hazmat Suit's 50% cap, so bring anti-radiation pills too.",
    },
    scientistLocations: [
      "launch building entrances (all 4 doors) -- heaviest concentration, mostly Heavy Scientists",
      "Industrial yard and factory floor between the launch building and the jump puzzle -- regular Scientists on roaming patrol",
      "Factory roof/helipad -- 1-2 guarding the crashed helicopter and its 2 Elite Crates",
      "Bradley APC patrols the outer perimeter road on a fixed loop and fires on anything in range, including scientists",
    ],
    access:
      "Swipe a Green Keycard and slot 2 Electric Fuses to power the system, then a Red Keycard opens the loot complex -- any of its 4 doors lead to the same interior. A full run takes about 8-12 minutes once you know the route.",
    loot: [
      "1 Military Crate at the launch crane",
      "2 Military Crates + 1 Elite Crate in the jump puzzle under the crane",
      "2 Military Crates in the industrial area",
      "1 Military Crate + 1 Elite Crate in the office area",
      "3 Military Crates inside the factory",
      "3 Military Crates + 2 Elite Crates on the factory roof",
      "Green/Blue Keycards last 4 swipes, Red lasts 2 -- one of each covers the whole run",
    ],
    power: {
      how: "Requires Power Plant at grid stage 4. Hold E on the Satellite Control Computer -> Open Inventory, and insert an MLRS Aiming Module + 10x Tech Trash to power it on.",
      effect:
        "Pick a satellite by payload size and remaining thruster burns, then spend those burns on the coordinate controls to steer its landing zone before locking the trajectory -- impact follows about 10 minutes later, and crates need to cool down before looting.",
    },
    mainImage: "monument-images/launch-site/main.png",
    walkthrough: [
      {
        title: "Gear up",
        phase: "Prep & Approach",
        text: "Full Hazmat Suit, anti-radiation pills, a mid-to-high tier weapon, and medkits. The launch building's upper rooms hit radiation level 52, past what Hazmat alone covers.",
      },
      {
        title: "Approach carefully -- watch for Bradley",
        phase: "Prep & Approach",
        text: "The APC loops the perimeter road and engages on sight. Follow a route that keeps distance from its path rather than crossing it in the open.",
      },
      {
        title: "Power the first fuse box",
        phase: "Power the Complex",
        text: "The first Electric Fuse box sits just inside the launch building's entrance -- slot the fuse and flip the switch to begin powering the green-card door. Expect Scientists clustered near the launch building's entrances.",
      },
      {
        title: "Swipe the Green Keycard",
        phase: "Power the Complex",
        text: "With the first fuse powered, the green-lit door reads your Green Keycard -- swipe to continue deeper into the complex.",
      },
      {
        title: "Power the second fuse box",
        phase: "Power the Complex",
        text: "A second fuse box and switch sit further in -- power it the same way to bring the rest of the interior online, including the red-card door.",
      },
      {
        title: "Swipe the Red Keycard into the jump puzzle",
        phase: "Jump Puzzle & Loot",
        text: "The red-lit door inside the main building is the entrance to the jump puzzle, not a separate loot room -- once powered, swipe your Red Keycard here to climb up through the interior. It only lasts 2 swipes, so commit to the route.",
      },
      {
        title: "Climb the jump puzzle and loot the windows",
        phase: "Jump Puzzle & Loot",
        text: "Work your way up through the jump puzzle's window rooms -- 2 Military Crates and 1 Elite Crate spawn here, plus more through the office and factory interior on the way.",
      },
      {
        title: "Loot the factory roof",
        phase: "Factory Roof",
        text: "The jump puzzle route tops out at the factory roof -- its crashed helicopter marks the richest single spot on the monument: 3 Military Crates + 2 Elite Crates.",
      },
    ],
    powerWalkthroughLabel: "Satellite Crash",
    powerWalkthrough: [
      {
        title: "Find the Satellite Control Computer",
        text: "The Cobalt Space Center building houses the Control Room and its Satellite Control Computer terminal -- this is purely for the satellite event, separate from the launch building's keycard loot run.",
      },
      {
        title: "Check the power grid",
        text: "The Satellite Control Computer needs Power Plant running at grid stage 4 before it'll accept components -- keep Power Plant's Heavy Fuses maintained if the terminal won't take input.",
      },
      {
        title: "Power the terminal",
        text: "Hold E on the Satellite Control Computer and open your inventory, then insert an MLRS Aiming Module + 10 Tech Trash to bring it online.",
      },
      {
        title: "Pick a satellite and steer it",
        text: "The terminal lists available satellites by payload size and remaining thruster burns. Spend those burns on the coordinate controls to shift or tighten the landing zone -- more fuel spent means more control, but less fuel left makes the eventual salvage more valuable.",
      },
      {
        title: "Lock the trajectory",
        text: "Once you're happy with the target, lock it in. Impact follows in about 10 minutes and triggers a server-wide crash event -- crates spill at the site and need to cool down before looting.",
      },
    ],
  },
  Airfield: {
    keycards: ["green", "blue"],
    hostile: "A small squad (roughly 3) of Scientists guards the Armory and its connecting corridors; a few more patrol the runway and hangars.",
    radiation: { level: "medium", protection: "15% protection (a mid-tier clothing set) covers it -- a Hazmat Suit isn't necessary." },
    scientistLocations: [
      "Armory building -- the main cluster, guarding the Red Keycard reward room",
      "Corridors connecting the Armory to the hangars -- roaming patrol",
      "Runway and open tarmac -- light, scattered patrol",
    ],
    loot: ["Military crates with weapons, ammunition, and components", "The Armory holds a Red Keycard reward"],
    access:
      "2 Electric Fuses + Green Keycard + Blue Keycard, used in that order: fuse one powers the green door, fuse two (past it) powers the blue door and its Red Keycard reward.",
    power: {
      how: "Charge either of the two new terminals on the control tower's 2nd floor.",
      effect:
        "The smaller terminal boosts map-wide airdrop fall rate; the larger one calls a Chinook resupply crate to the airfield tarmac. Both slowly drain charge after activating.",
    },
    mainImage: {
      src: "monument-images/airfield/main.jpg",
      credit: "Rust Fandom",
      creditUrl: "https://rust.fandom.com/wiki/Airfield",
    },
    walkthrough: [
      {
        title: "Gear up and find the garage entrance",
        text: "Bring a Green Keycard, a Blue Keycard, and 2 Electric Fuses if you already have them -- if not, this run doubles as a card-collection trip. Enter the main building on the side across the runway from the hangars, through the door inside the garage.",
      },
      {
        title: "Power the first fuse box",
        text: "Turn right into the small room just inside, slot the first fuse, and flip the switch to start the timer.",
      },
      {
        title: "Swipe the Green Keycard in the tunnel",
        text: "Head to the tunnel entrance between hangars 2 and 3, climb down the ladder, turn right, and swipe your Green Keycard at the door. One crate sits just past it.",
      },
      {
        title: "Power the second fuse box",
        text: "Turn right again and slot the second fuse to bring the blue door online.",
      },
      {
        title: "Swipe the Blue Keycard for the reward room",
        text: "Return to the blue door and swipe in -- 7 crates and a Red Keycard are waiting.",
      },
      {
        title: "Watch for the Armory guards",
        text: "About 3 Scientists patrol the Armory and its connecting corridors throughout the run -- expect resistance at any point above, not just on approach.",
      },
    ],
  },
  "Military Tunnels": {
    keycards: ["green", "blue", "red"],
    hostile:
      "Around 25-30 armed Scientists total, patrolling in tight clusters of 4-5 rather than solo -- one of the highest scientist counts of any monument.",
    radiation: {
      level: "high",
      protection: "11%+ covers the entrance tunnels, 25-26%+ recommended for the deeper labs and mine exits.",
    },
    scientistLocations: [
      "Overhead walkway near the main entrance -- a sentry scientist",
      "Storage Laboratory area and Armory -- 2-3 guarding the green-card puzzle",
      "The silo shaft -- 2 patrolling",
      "Red train cart (elite crate area) -- a heavy guard cluster",
      "Laboratory rooms and both exit hallways -- several more scattered through the back half",
    ],
    access:
      "Green Keycard + fuse starts a timer for the Armory's Shelter 4 Storage door, a lab switch opens the blue-card readers for about 4.5 minutes, and a red-card timer switch only holds the final door open for about 10 seconds within a 10-minute window.",
    loot: ["Military-grade crates and components", "Elite loot sits behind the red-card door at the end of the puzzle chain, plus 4 elite crates on the red train cart"],
    mainImage: {
      src: "monument-images/military-tunnels/main.jpg",
      credit: "Corrosion Hour",
      creditUrl: "https://www.corrosionhour.com/rust-military-tunnel-monument-guide/",
    },
    walkthrough: [
      {
        title: "Suit up for radiation",
        text: "11%+ protection covers the entrance tunnels; bump that to 25-26%+ before pushing into the deeper labs and mine exits.",
      },
      {
        title: "Push in slow past the main entrance",
        text: "A sentry Scientist watches the overhead walkway right at the entrance -- clear it before advancing. About 25-30 Scientists total patrol the tunnels in tight clusters of 4-5, so don't round a corner into a full group blind.",
      },
      {
        title: "Find the Armory and power the green door",
        text: "Past the entrance, the tunnel opens into the Storage Laboratory area -- the Armory sits off this section, guarded by 2-3 Scientists. Its fuse box and timer switch power the green-card door; slot the fuse, flip the switch, and swipe green to start the timer on the Shelter 4 Storage door.",
      },
      {
        title: "Flip the lab switch",
        text: "Continue into the Laboratory rooms and find the switch that unlocks the blue-card readers -- it stays open for about 4.5 minutes, so time your blue-card run around this window rather than wandering first.",
      },
      {
        title: "Find the red-card reader and commit to the sprint",
        text: "Further in, near the silo shaft (2 Scientists patrol here), a red-card timer switch and reader sit together. The final door only holds open for about 10 seconds within a 10-minute window, so plan your route to the red train cart before you swipe.",
      },
      {
        title: "Hit the red train cart",
        text: "The train cart with the crashed fuselage holds 4 Elite Crates behind a heavy Scientist guard -- worth clearing out. It's near both exit hallways, which have several more Scientists scattered through the back half of the tunnels.",
      },
    ],
  },
  "Power Plant": {
    keycards: ["green", "blue"],
    hostile: null,
    noteText: "No scientists here, unusually for its size.",
    radiation: {
      level: "high",
      protection:
        "About 25% covers the puzzle building itself, but the blue-card room and cooling tower are lethal-tier -- exceeding even a full Hazmat Suit's 50% cap, so bring anti-radiation pills. There's no single published number like Launch Site's here, so treat this room as extreme regardless.",
    },

    access:
      "Flip 2 switches (corner building + northwest shed) to start a timer, swipe a Green Keycard and flip a 3rd switch, place the single Electric Fuse on the 3rd floor, then swipe a Blue Keycard for the high-tier room.",
    loot: [
      "~7+ crates and 5 barrels across both card rooms",
      "A Red Keycard sits in the Blue room as loot, not a requirement to get in",
      "Monument-wide: 8 Military Crates, 1 Elite Crate, 23 basic crates, 49 barrels",
      "One Green + one Blue Keycard covers a full run (just 2 total swipes needed)",
    ],

    power: {
      how: "Insert Heavy Fuses (found in loot crates and Underwater Lab) into the new Heavy Fuse box in the green-card room -- each fuse burns for about 2 hours 40 minutes before needing replacement.",
      effect:
        "Ground zero for the map-wide power grid. A new Red Recycler here runs at 75% efficiency, compared to 50-60% for ordinary outdoor recyclers. More fuses installed across the map raises the grid's power stage, unlocking the features below at other monuments and boosting every outdoor recycler's efficiency.",
    },
    mainImage: {
      src: "monument-images/power-plant/main.jpg",
      credit: "Rust Fandom",
      creditUrl: "https://rust.fandom.com/wiki/Power_Plant",
    },
    walkthrough: [
      { title: "Flip the first switch", text: "In the 3-story corner building, find the switch under the stairs and flip it." },
      {
        title: "Flip the second switch and start the timer",
        text: "Move diagonally across the monument to the small red building with the slanted roof, flip its switch, then trigger the timer.",
      },
      {
        title: "Swipe the Green Keycard",
        text: "Head to the big grey building's left side and swipe green -- 1-3 crates and 5 barrels are inside. A third switch sits on the first floor; flip it too.",
      },
      { title: "Power the fuse box", text: "Climb the stairs past the blue door, turn left, and slot the single Electric Fuse." },
      {
        title: "Swipe the Blue Keycard",
        text: "Return to the blue door and swipe in for 4 crates and a Red Keycard. No scientists defend any of this -- the danger here is other players, not NPCs.",
      },
      {
        title: "Feed the power grid",
        text: "Separately from the loot puzzle, insert Heavy Fuses into the Heavy Fuse box in the green-card room to help raise the map-wide power grid stage. This doesn't gate any loot here -- it's a server-wide contribution, not a personal reward step.",
      },
    ],
  },
  "Water Treatment Plant": {
    keycards: ["blue"],
    hostile: null,
    noteText: "No scientist defenders -- one of the easiest Tier 2 monuments to solo.",
    radiation: { level: "medium", protection: "15-20% protection (mid-tier clothing) is enough." },
    loot: ["Military crates, a Red Keycard reward, and an Elite Crate"],
    access: "1 Electric Fuse + 1 Blue Keycard -- a rotating blast-door wheel mechanism gates the entrance, not a card reader.",
    power: {
      how: "Insert a gear (consumed on use) into each of the two new gearboxes, then spin the valve wheel to pressurize the tank.",
      effect:
        "Clears blockages and restores water flow to pipes/dispensers across the map -- 15,000 units per station, including one inside the plant itself. Needs periodic re-maintenance as gears deplete.",
    },
    mainImage: {
      src: "monument-images/water-treatment-plant/main.jpg",
      credit: "EIP Gaming",
      creditUrl: "https://eip.gg/rust/guides/water-treatment-plant-monument-guide/",
    },
    walkthrough: [
      { title: "Open the blast doors", text: "At the center building, hold E on the wheel until the two blast doors rise enough to duck under." },
      { title: "Loot the entry room", text: "4 crates sit just inside." },
      {
        title: "Power the fuse box and start the timer",
        text: "Head upstairs, slot the Electric Fuse, and start the clock -- the rest of this run is timed from here.",
      },
      {
        title: "Swipe the Blue Keycard",
        text: "Continue to the second floor of the adjoining building and swipe blue -- 6 crates plus a Red Keycard on the office desk are the reward.",
      },
      {
        title: "Flip the exit switch",
        text: "Find the switch near the Red Keycard's desk and flip it to reopen the blue doorway for a clean exit. No scientists defend any of this monument.",
      },
    ],
  },
  "Sewer Branch": {
    keycards: ["green"],
    hostile: null,
    noteText: "No scientist defenders -- a good beginner keycard run.",
    radiation: { level: "low", protection: "10-15% protection is enough -- light clothing covers it." },
    loot: ["Mid-tier crates, mostly components and mid-tier weapons", "The puzzle room also rewards a Blue Keycard"],
    access: "1 Electric Fuse + 1 Green Keycard -- the shortest, simplest keycard puzzle in the game.",
    walkthrough: [
      { title: "Power the fuse box", text: "At the red building, slot the fuse and flip the switch." },
      { title: "Head down the tunnel", text: "Exit and go down the tunnel facing the ladder, then left." },
      {
        title: "Swipe the Green Keycard",
        text: "About 3 crates and a Blue Keycard on a desk are the reward -- one of the earliest reliable Blue Keycard sources in a run. No scientists guard any of this.",
      },
    ],
    mainImage: {
      src: "monument-images/sewer-branch/main.jpg",
      credit: "EIP Gaming",
      creditUrl: "https://eip.gg/rust/guides/sewer-branch-monument-guide/",
    },
  },
  "Train Yard": {
    keycards: ["green", "blue"],
    hostile: "Only 2 Scientists total, but they cover both approach routes -- light for a Tier 2 monument.",
    radiation: {
      level: "low",
      protection: "Basic clothing is enough in most of the tower; a few interior spots run a little hotter but a full Hazmat Suit is overkill.",
    },
    scientistLocations: [
      "1 on the catwalk leading into the tower",
      "1 inside the card (keycard) building",
    ],
    access: "Green Keycard + Blue Keycard plus an electric fuse for the fuse box at the tower's base -- the puzzle runs vertically up the tower.",
    loot: [
      "1 crate + 3 barrels behind the green-card door, 9 crates + a Red Keycard behind the blue-card door at the top",
      "More crates spawn in the parked train cars around the base",
      "On-site Recycler and a Tier 1 workbench",
    ],
    mainImage: {
      src: "monument-images/train-yard/main.jpg",
      credit: "Rust Fandom",
      creditUrl: "https://rust.fandom.com/wiki/Train_Yard",
    },
    walkthrough: [
      {
        title: "Flip the first switch in the Generator Building",
        text: "This is where one of the monument's 2 Scientists is most often posted -- clear the area and flip the switch to start the puzzle.",
      },
      {
        title: "Clear the Tower Building and flip the second switch",
        text: "Fight up through the Tower Building to its switch and flip it quickly -- the power window it opens is short.",
      },
      {
        title: "Place the fuse in the Main Building",
        text: "Head to the Main Building and slot the Electric Fuse to finish powering the puzzle.",
      },
      {
        title: "Swipe the Green Keycard",
        text: "Climb one floor and swipe green for 1 crate and 3 barrels.",
      },
      {
        title: "Swipe the Blue Keycard",
        text: "Climb another floor and swipe blue for 9 crates and a Red Keycard. Outside the puzzle, only 2 Scientists patrol the whole monument -- one on the entry catwalk, one in the card building.",
      },
      {
        title: "Optional: run the train car unloader",
        text: "With a spare Green Keycard, a spare fuse, and about 40 Low Grade Fuel, dock oil-tanker or trough train cars under the unloading chute and use the Switch Tower's buttons to drain them for extra loot -- a repeatable side activity, not required for the main puzzle.",
      },
    ],
  },
  "Giant Excavator Pit": {
    keycards: [],
    hostile: "No card puzzle -- starting the excavator's engine draws roughly 17 Scientists to fight off, all arriving at once rather than patrolling beforehand.",
    radiation: {
      level: "low",
      protection: "~10% protection is enough -- a burlap set covers it.",
    },
    scientistLocations: ["Scientists spawn in and around the excavator itself the moment its engine is started -- there's no patrol beforehand to scout."],
    loot: [
      "Primarily a bulk-resource run -- feed it diesel to auto-mine HQM, metal, stone, and sulfur from two collection points",
      "A handful of scattered crates around the pit, but no keycard puzzle",
      "On-site Recycler",
    ],
  },
  "Ferry Terminal": {
    keycards: [],
    hostile: null,
    noteText: "No scientists and no radiation -- fully safe from NPCs (though still open-world PvP).",
    radiation: null,
    loot: [
      "~22 barrels and ~12 crates -- modest but not the weakest in the game",
      "A Green Keycard sometimes turns up here as loot, not a requirement",
      "Recycler, repair bench, and research table all on-site",
      "The jump-puzzle tower's top platform is the single richest spot -- up to 6 barrels and 2 crates",
    ],
  },
  "Arctic Research Base": {
    keycards: ["blue"],
    hostile:
      "6-8 winter-camo Heavy Scientists -- notably the only Scientists in the game that self-heal over time, so focus each one down fast rather than spreading damage.",
    radiation: null,
    scientistLocations: [
      "Patrol throughout the base from the start -- unlike most keycard monuments there's no dormant/power-on trigger here.",
    ],
    access: "1 Blue Keycard, no fuse -- two separate Blue Card Rooms near the base's center, no green or red tier involved.",
    loot: [
      "15 basic crates and 5 military crates",
      "One Blue Card Room holds a snowmobile (feed it Low Grade Fuel to claim it); the other has a Red Keycard sitting as loot only, not required for anything here",
      "On-site Recycler -- the only scientist-defended monument that has one",
    ],
    mainImage: {
      src: "monument-images/arctic-research-base/main.jpg",
      credit: "EIP Gaming",
      creditUrl: "https://eip.gg/rust/guides/arctic-research-base-monument/",
    },
    walkthrough: [
      {
        title: "Bring warm clothing",
        text: "No radiation here, but it's the snow biome -- cold exposure is the real hazard. A parka or coat set does the job.",
      },
      {
        title: "Clear the scientists fast",
        text: "6-8 winter-camo Scientists patrol the base, and this is the only monument where Scientists heal themselves over time -- focus each one down before moving to the next rather than spreading damage.",
      },
      {
        title: "Swipe into the Blue Card Rooms",
        text: "Just a Blue Keycard, no fuse needed. Two Blue Card Rooms sit near the base's center -- swipe both.",
      },
      {
        title: "Grab the snowmobile and the Red Keycard",
        text: "One Blue Card Room holds a snowmobile -- feed it Low Grade Fuel to claim it. The other has a Red Keycard sitting as loot, not required anywhere, just a good pickup.",
      },
      {
        title: "Loot the rest",
        text: "15 basic crates, 5 military crates, and generous Low Grade Fuel/food spawns, plus the only Recycler on a scientist-defended monument.",
      },
    ],
  },
  "Small Oil Rig": {
    keycards: ["green", "blue", "red"],
    hostile:
      "15 Scientists patrol across the rig's 4 levels, and hacking the code-locked crate on Level 4 starts a 15-minute timer that ends with a Chinook dropping 5-6 Heavy Scientists (these take 5 headshots to kill, compared to 3 for a regular Scientist) -- sources don't fully agree on the exact drop count.",
    radiation: null,
    scientistLocations: [
      "Level 0 (base/waterline): 1",
      "Level 1: 2",
      "Level 2: 5 -- the heaviest concentration",
      "Level 3: 2, guarding the green-card yellow building",
      "Level 4 (top): 6, around the white office building and the elite/code-locked crate",
    ],
    access:
      "Green Keycard opens 3 containers in the Level 3 yellow building; the Level 4 elite crate needs both Blue and Red Keycards; hacking the code-locked crate on Level 4 triggers the Chinook event (resets if all Heavies die, the crate is looted, or everyone leaves).",
    loot: ["Military crates across all 4 levels plus one code-locked crate with high-end loot", "Scientists respawn roughly 24 minutes after being cleared"],
    power: {
      how: "Flip the new switch in the Blue-card puzzle room (needs the grid at a sufficient power stage).",
      effect: "Pumps Crude Oil to The Dome's tank at half rate for about 20 minutes.",
    },
    mainImage: {
      src: "monument-images/small-oil-rig/main.jpg",
      credit: "Rust Fandom",
      creditUrl: "https://rust.fandom.com/wiki/Oil_Rig",
    },
    walkthrough: [
      {
        title: "Get out to the rig",
        text: "Bring a boat if it isn't near shore -- no keycard is needed just to board, so you can start clearing from the waterline right away.",
      },
      {
        title: "Clear level by level",
        text: "15 Scientists total across the rig: 1 at the base/waterline, 2 on Level 1, 5 on Level 2 (the heaviest concentration), 2 on Level 3, and 6 on Level 4. Fight your way up floor by floor rather than rushing straight to the top and getting surrounded.",
      },
      {
        title: "Swipe the Green Keycard in the yellow building",
        text: "Level 3's yellow building is where the green-card containers are -- 2 Scientists guard this floor. Swipe in for 3 containers' worth of loot.",
      },
      {
        title: "Blue + Red for the elite crate",
        text: "On Level 4, the white office building holds the elite crate, but it takes both a Blue and a Red Keycard together to unlock -- 6 Scientists patrol this top floor around the building and the code-locked crate.",
      },
      {
        title: "Decide on the Chinook event",
        text: "The code-locked crate is also on Level 4. Hacking it starts a 15-minute timer that ends with a Chinook dropping 5-6 Heavy Scientists (these take 5 headshots to kill, compared to 3 for a regular Scientist) -- only trigger it if you're ready for that fight. It resets if all the Heavy Scientists die, the crate gets looted, or everyone leaves.",
      },
      { title: "Loot and leave", text: "Scientists respawn in about 24 minutes after a clear -- don't linger on the rig past that window." },
    ],
  },
  "Large Oil Rig": {
    keycards: ["green", "blue", "red"],
    hostile:
      "23 Scientists patrol across the rig's 7 levels, and hacking the code-locked crate on Level 6 starts a 15-minute timer that ends with a Chinook dropping 10 Heavy Scientists (these take 5 headshots to kill, compared to 3 for a regular Scientist).",
    radiation: null,
    scientistLocations: [
      "Level 0: 2",
      "Level 1: 3",
      "Level 2: 2",
      "Level 3: 2, guarding the green-card containers",
      "Level 4: 4, guarding the blue-card containers",
      "Level 5: 3",
      "Level 6 (top): 7 -- the heaviest concentration, guarding the red-card containers and the code-locked crate",
    ],
    access: "Green, Blue, and Red Keycards each gate their own container sets on Levels 3/4/6; hacking the code-locked crate on Level 6 triggers the Chinook event.",
    loot: [
      "The best crates outside Launch Site -- up to 14 containers on Level 6 alone, roughly 60+ across the whole rig, and the code-locked crate",
      "Scientists respawn roughly 24 minutes after being cleared",
    ],
    power: {
      how: "Flip the new switch in the Red-card puzzle room (needs the grid at a sufficient power stage).",
      effect: "Pumps Crude Oil to The Dome's tank at full rate for about 20 minutes -- running both rigs at once gives 1.5x combined output.",
    },
    mainImage: {
      src: "monument-images/large-oil-rig/main.jpg",
      credit: "Corrosion Hour",
      creditUrl: "https://www.corrosionhour.com/rust-large-oil-rig-monument-guide/",
    },
    walkthrough: [
      {
        title: "Prepare for a real fight",
        text: "23 Scientists patrol across 7 levels here -- the hardest oil rig by a wide margin. Bring a full team, full ammo, and expect a long clear.",
      },
      {
        title: "Work up the levels",
        text: "Scientists thin out unevenly as you climb: 2 on Level 0, 3 on Level 1, 2 on Level 2, 2 on Level 3, 4 on Level 4, 3 on Level 5, and 7 on Level 6 at the top -- the heaviest concentration. Clear floor by floor rather than skipping straight to the top and missing the rest.",
      },
      {
        title: "Swipe the Green, Blue, and Red keycard rooms",
        text: "Each color gates its own container set: green on Level 3, blue on Level 4, red on Level 6. Bring all three cards to clear every room in one pass.",
      },
      {
        title: "Hack the crate",
        text: "The code-locked crate sits on Level 6 alongside the red-card containers. Hacking it starts a 15-minute timer that ends with a Chinook dropping 10 Heavy Scientists -- clear and secure a safe area on that floor first.",
      },
      {
        title: "Grab the big loot",
        text: "Up to 14 containers on Level 6 alone, roughly 60+ across the whole rig -- the best crate density outside Launch Site. Scientists respawn about 24 minutes after a clear.",
      },
      {
        title: "Watch for other teams",
        text: "Oil rigs are a common flashpoint for fights with other players -- expect company on the water and the deck, especially once the Chinook alarm sounds and draws attention from across the map.",
      },
    ],
  },
  "Underwater Lab": {
    keycards: ["green", "blue", "red"],
    hostile:
      "4-8 Scientists in hazmat suits per dive (more on labs with more modules), carrying SARs or MP5s. Blue-card modules tend to be defended harder since their loot is better.",
    radiation: null,
    scientistLocations: [
      "Distributed per-module rather than fixed -- larger labs (6+ modules) run toward the high end of the 4-8 range, smaller labs (2-3 modules) toward the low end",
      "Keycard-gated modules are more heavily guarded than the basic, cardless modules",
    ],
    access: "Reach it via a moon pool (submarine) or a swim-through hatch (scuba gear) -- most modules need no keycard, but some gate extra loot behind green/blue/red + a fuse.",
    loot: [
      "High-value crates, most needing no keycard, with Elite Crates rolling noticeably better than a land green/blue puzzle",
      "Interior rooms are pressurized so you don't burn oxygen once inside, but the connecting corridors between modules are still flooded -- air pockets there refill your tank",
    ],
    power: {
      how: null,
      effect: "No structural changes, but its crates are now a confirmed drop source for Heavy Fuses -- the item that powers Power Plant's new grid.",
    },
    mainImage: {
      src: "monument-images/underwater-lab/main.jpg",
      credit: "Facepunch Studios",
      creditUrl: "https://rustly.com/monuments/underwater-labs/",
    },
    walkthrough: [
      {
        title: "Gear up before diving",
        text: "Bring a full set of keycards -- they don't reliably respawn inside -- plus scuba gear or a submarine. A submarine gets you straight in via a moon pool; scuba gear means swimming to a hatch instead.",
      },
      {
        title: "Watch your oxygen in the flooded sections",
        text: "Interior rooms are pressurized and safe to breathe in, but the connecting corridors are still flooded -- air pockets there refill your tank, so plan your route between them.",
      },
      {
        title: "Clear each module as you go",
        text: "4-8 Scientists in hazmat suits total, more on larger labs. Blue-card modules are defended harder since their loot is better.",
      },
      {
        title: "Work the card chain",
        text: "Most modules need no card at all; green/blue/red-gated modules hold progressively better loot, the same tiering as land monuments.",
      },
      {
        title: "Loot and surface carefully",
        text: "Elite Crates here roll noticeably better than a land green/blue puzzle. Retrace your route -- or use a fresh air pocket -- to make it back to the surface.",
      },
    ],
  },
  Outpost: {
    keycards: [],
    safeZone: true,
    loot: ["Safe zone -- no PvP", "Vending machines, a recycler, and the gambling wheel", "A small band of Scientists patrols just outside the gate"],
  },
  "Bandit Camp": {
    keycards: [],
    safeZone: true,
    loot: ["Safe zone -- no PvP", "Black-market vending machines and the gambling wheel"],
  },
  "Abandoned Military Base": {
    keycards: [],
    hostile: "No radiation here, unusually for its size -- but up to 8 Scientists armed with LR-300s/MP5s patrol it at any time.",
    radiation: null,
    scientistLocations: [
      "No fixed layout -- the base uses 4 procedurally-generated templates per map, so scientist and loot spots differ server to server. There are no keycard-locked rooms, so clearing scientists is the only gate to looting.",
    ],
    loot: [
      "Roughly 10 barrels and 10 crates total -- component, food, medical, fuel, and vehicle-part crates",
      "Also the MLRS heavy-vehicle spawn point (2 seats, load rockets into the rear bay)",
    ],
  },
  "Satellite Dish": {
    keycards: ["green"],
    hostile: null,
    noteText: "No scientists guard this one.",
    radiation: { level: "low", protection: "10% protection is enough -- basic clothing, no hazmat needed." },
    access: "1 Green Keycard + 1 electric fuse opens the puzzle reward room.",
    loot: [
      "Basic crates and barrels around the perimeter, plus more basic crates up the dish stairways -- no military-tier crates spawn here",
      "2 basic crates inside the puzzle room, plus a Blue Keycard on the desk -- one of the earliest Blue Keycard sources",
      "Recycler and research table inside the satellite foundations",
    ],
    mainImage: {
      src: "monument-images/satellite-dish/main.jpg",
      credit: "Corrosion Hour",
      creditUrl: "https://www.corrosionhour.com/rust-satellite-monument-guide-by-jfarr/",
    },
    walkthrough: [
      { title: "Head to the two metal sheds", text: "Away from the direction the big dish points, you'll find two small metal shacks close together." },
      {
        title: "Power it and swipe green",
        text: "The first shed has the fuse box -- insert your fuse and flip the outside switch. The second shed has the green-card reader -- swipe to open.",
      },
      {
        title: "Loot the puzzle room",
        text: "2 basic crates plus a Blue Keycard on the desk -- one of the earliest Blue Keycard sources in a run. A red button by the door reopens it if it swings shut.",
      },
      {
        title: "Grab the rest",
        text: "Basic crates scattered around the perimeter and up the dish stairways (no military-tier loot here), plus a Recycler and research table at the base.",
      },
    ],
  },
  "The Dome": {
    keycards: [],
    hostile: null,
    noteText: "No scientists, despite appearances.",
    radiation: { level: "low", protection: "Light clothing (burlap-tier) is enough -- no hazmat needed." },
    loot: [
      "5 crates near the top -- 4 Military Crates plus 1 at the entrance -- and 5 more spread across the lower/mid interior",
      "Crude oil and diesel barrels cluster beneath the dome itself; two small oil refineries sit in sheds around the base",
      "Two ways up: a faster route with a risky jump, or a slower, safer climb through the support pipes",
    ],
    power: {
      how: "Connect a vehicle's Tanker Module with the Hose Tool at one of the Sphere Tank's 3 pumps.",
      effect: "Fills the tanker with crude oil fed by both Oil Rigs -- drive to a car lift to extract it.",
    },
  },

  "Oxum's Gas Station": {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation -- a quick, safe roadside stop.",
    radiation: null,
    loot: ["Modest loot on its own -- a handful of crates and barrels", "Check the cave underneath for car parts"],
    power: {
      how: null,
      effect: "New functional powered garage door and a working car lift on-site, plus improved car-part spawns in the cave underneath.",
    },
  },
  Supermarket: {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation, no locked doors -- one of the safest early loot stops in the game.",
    radiation: null,
    loot: [
      "Roughly 5 barrels and 10 crates -- mostly food and basic supplies",
      "A guaranteed Green Keycard spawns on a desk, freely accessible -- not gated behind a puzzle, just a good place to pick one up",
      "On-site Recycler out back",
    ],
    power: {
      how: null,
      effect: "New powered freezer providing chilled food loot, with larger and better food-item spawns than before.",
    },
  },
  "Nuclear Missile Silo": {
    keycards: ["red"],
    hostile:
      "The hardest single-monument run against Scientists in the game -- 26+ heavily-armored Scientists spread across the surface and 5 underground levels, on top of a doomsday-missile launch event once you're deep enough.",
    radiation: {
      level: "high",
      protection: "25%+ protection recommended throughout; stay well clear of the warhead on Level 5 to avoid rapid radiation buildup.",
    },
    scientistLocations: [
      "Surface: ~4 Scientists patrolling the whole above-ground compound",
      "Underground Level 0: 1 heavily-armored Scientist in Office 1",
      "Underground Level 1: 1-2 at the stairs/platform, plus roamers -- also where you'll meet 3 more on the way back out through Lobby 1",
      "Underground Level 2: up to 11 total -- 1 in Lobby 2-A that opens fire immediately, 8-10 more in the passthrough lobby, and several in the Admin Office gauntlet",
      "Underground Levels 3-4: up to 2 heavily-armored Scientists patrolling between them",
      "Underground Level 5 (warhead cavern): ~3 remaining -- at least 1 in Conical Passage 1, 1 patrolling near the truck, and 1 firing from below in the final passage",
    ],
    access: "1 Red Keycard swiped at the surface hatch plus the red button opens the primary entrance; an electric fuse powers the complex's systems.",
    loot: [
      "~30 crate spawns throughout, described as very high density for the monument's size",
      "3 diesel barrels and 1 Elite Crate (in the pickup truck) on Level 5",
      "No recyclers or workbenches anywhere inside -- loot runs, not a base-building stop",
    ],
    mainImage: {
      src: "monument-images/nuclear-missile-silo/main.jpg",
      credit: "Corrosion Hour",
      creditUrl: "https://www.corrosionhour.com/rust-nuclear-missile-silo-monument-guide/",
    },
    walkthrough: [
      {
        title: "Full hazmat, full loadout",
        text: "25%+ radiation protection minimum, 200+ rounds of mid-tier ammo, and 6-8 medkits -- this is the hardest single-monument run in the game, and running out of supplies mid-descent is a common way to die here.",
      },
      {
        title: "Clear the surface",
        text: "About 4 Scientists patrol the above-ground compound before you even reach the hatch -- clear them before you're committed to fighting underground too.",
      },
      {
        title: "Swipe in at the hatch",
        text: "1 Red Keycard plus the red button at the surface hatch opens the primary entrance; an Electric Fuse powers the complex's systems once you're inside.",
      },
      {
        title: "Push through Levels 0-1",
        text: "A single heavily-armored Scientist holds Office 1 on Level 0. Level 1 has 1-2 more at the stairs and platform plus roamers -- this is also where you'll meet Scientists again on the way back out through Lobby 1.",
      },
      {
        title: "Descend carefully through Level 2",
        text: "This is the worst chokepoint in the whole silo -- up to 11 Scientists total, including one in Lobby 2-A that opens fire the instant you enter, 8-10 more in the passthrough lobby, and several scattered through the Admin Office gauntlet.",
      },
      {
        title: "Clear Levels 3-4",
        text: "Only about 2 heavily-armored Scientists patrol between these two levels -- a breather compared to Level 2, but stay alert.",
      },
      {
        title: "Push to Level 5 and loot the warhead cavern",
        text: "About 3 Scientists remain here -- one in Conical Passage 1, one patrolling near the pickup truck, and one firing from below in the final passage. The truck itself holds 3 diesel barrels and 1 Elite Crate, the best loot on the level.",
      },
      {
        title: "Don't loiter near the warhead",
        text: "Radiation stacks fast the closer you stay to it -- grab the truck's loot and move on rather than lingering in the cavern.",
      },
      {
        title: "Fight your way back out",
        text: "Lobby 1 on the return route re-populates with 3 more heavily-armored Scientists -- don't assume the path you cleared on the way in is still clear.",
      },
    ],
  },
  "Apartment Complex": {
    keycards: [],
    safeZone: true,
    loot: [
      "Safe zone in the common areas (lobbies, corridors, shops) -- but stepping into a rented room flips that room into a Combat Zone",
      "Rent a room per wipe: Basement (~25 scrap + 10/day), Standard (~150 scrap + 50/day), or Penthouse (~350 scrap + 100/day) for personal storage",
      "14 rentable vending-machine shop stalls (100 scrap + 10/hour upkeep, one per Steam account)",
      "An Apartment Key (1,000 scrap, one-time use) lets you force entry into someone else's occupied room for a short window to raid it",
      "Minimal ambient loot on its own -- this monument is a player-economy hub, not a loot run",
      "Miss an upkeep payment by more than 24 hours and the room/shop is evicted, with its contents lost",
    ],
  },
  "Large Barn": {
    keycards: [],
    safeZone: true,
    loot: [
      "Safe zone guarded by AI auto-turrets -- holster your weapon on entry or you'll be warned, then shot",
      "Buy a Saddle from the Stable Shopkeeper (single ~75 scrap, double ~90 scrap) to claim a horse",
      "Press E on a horse before claiming it -- speed and stats vary between individual horses",
      "A comfort barrel on-site for slow healing while you shop",
    ],
  },
  "The Ranch": {
    keycards: [],
    safeZone: true,
    loot: [
      "A smaller, more compact version of Large Barn -- same horse-buying function in a tighter footprint",
      "Safe zone guarded by AI auto-turrets -- holster your weapon on entry",
      "Buy a Saddle from the Stable Shopkeeper (single ~75 scrap, double ~90 scrap) to claim a horse",
      "A comfort barrel on-site for slow healing",
    ],
  },
  Stables: {
    keycards: [],
    safeZone: true,
    loot: [
      "Functionally the same horse-purchase monument as The Ranch -- a compact stable row behind fencing, guarded by AI auto-turrets",
      "Buy a Saddle from the Stable Shopkeeper to claim a horse; press E to check its stats before you commit",
    ],
  },
  Harbor: {
    keycards: ["green", "blue"],
    hostile: null,
    noteText: "No scientists (Small or Large variant) unless the Cargo Ship happens to be docked -- otherwise fully clear of NPCs.",
    radiation: null,
    access:
      "Both variants: 1 Electric Fuse to power the puzzle shed's switch, then a Green Keycard to unlock the room -- inside is a Blue Keycard as a reward, not a requirement. Small Harbor's green-card access is timed, so don't linger between doors.",
    loot: [
      "Large Harbor: about 45 barrels, about 10 crates, a lootable Blue Keycard, a Recycler in the shipping-building courtyard, and a small oil refinery between Piers 2 and 3",
      "Small Harbor: about 50 barrels, about 12 crates, a Recycler (moved further inland for cover in a past update), and a public oil refinery -- note it isn't secured, so anyone can use it",
      "Both have a train-tunnel entrance and a public telephone",
    ],
    mainImage: {
      src: "monument-images/harbor/main.jpg",
      credit: "Corrosion Hour",
      creditUrl: "https://www.corrosionhour.com/rust-large-harbor-monument-guide/",
    },
    walkthrough: [
      {
        title: "Find the puzzle shed",
        text: "Large Harbor: near the center, past a 6-wheeled truck and two large fuel tanks. Small Harbor: same setup, marked on the map near D11/H2. Both have an outside switch and an inside fuse box.",
      },
      {
        title: "Power it",
        text: "Insert your Electric Fuse in the fuse box, then flip the switch outside.",
      },
      {
        title: "Swipe the Green Keycard",
        text: "A second small building nearby has a glowing green keypad -- swipe to unlock it. On Small Harbor this access is temporary, so don't dawdle.",
      },
      {
        title: "Collect the Blue Keycard reward",
        text: "The room you just opened with the Green Keycard holds crates plus a Blue Keycard sitting on a desk -- the blue card is a reward you find here, not something you needed to get in.",
      },
      {
        title: "Grab the rest",
        text: "Large Harbor: about 45 barrels, about 10 crates, a Recycler in the shipping-building courtyard, a small oil refinery between Piers 2 and 3. Small Harbor: about 50 barrels, about 12 crates, a Recycler moved inland, an unsecured public oil refinery. Both have a train-tunnel entrance and a public telephone.",
      },
    ],
  },
  Junkyard: {
    keycards: [],
    hostile: null,
    noteText: "No scientists and low/no radiation -- a solid first stop for brand-new players.",
    radiation: null,
    loot: [
      "No keycards or puzzle -- just the magnet crane and car crusher: pick up junk cars with the crane, feed them into the crusher for scrap and components",
      "A full crane-and-crusher run nets roughly 140+ scrap",
      "On-site Recycler",
    ],
  },
  Lighthouse: {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation, no gear required, and no keycard doors -- one of the fastest monuments in the game to clear.",
    radiation: null,
    loot: ["4-5 crates and about 10 mixed barrels", "A Green Keycard sometimes spawns as loot at the top of the internal stairs -- not required to get in", "Full clear takes 3-5 minutes"],
  },
  "Mining Outpost": {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation -- one of the only monuments with neither.",
    radiation: null,
    loot: [
      "A steady spread of crates and barrels for a Tier 1 stop",
      "A Recycler sits directly across from the repair bench -- reachable through the nearest window too, but getting boxed in inside is a common death trap",
    ],
  },
  "HQM Quarry": {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation, no puzzle -- pure resource infrastructure.",
    radiation: null,
    loot: [
      "Load diesel into the quarry engine to auto-mine HQM ore -- one can of diesel runs it for ~2 minutes and yields about 100 HQM ore",
      "Public and contested -- guard it if you're running it for raid materials",
    ],
  },
  "Stone Quarry": {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation, no puzzle -- pure resource infrastructure.",
    radiation: null,
    loot: [
      "Load diesel into the quarry engine to auto-mine Stone -- one can of diesel runs it for ~2 minutes and yields about 10,000 stone",
      "Rarely contested since stone is easy to gather by hand -- often the safest place to burn spare diesel",
    ],
  },
  "Sulfur Quarry": {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation, no puzzle -- pure resource infrastructure.",
    radiation: null,
    loot: [
      "Load diesel into the quarry engine to auto-mine Sulfur ore -- one can of diesel runs it for ~2 minutes and yields about 2,000 sulfur ore",
      "Public and contested -- guard it if you're running it for raid materials",
    ],
  },
  Swamp: {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation, no keycard doors -- also fully buildable, unusually for a monument.",
    radiation: null,
    loot: [
      "Two swamp-biome cabins connected by a decayed walkway -- 2 loot crates (medical or food-type), one outside near the trade window, one inside",
      "Sulfur and a Green Keycard sometimes turn up here as loot -- not required to get in",
      "You can build directly against its boardwalks/raft, so some players fold it straight into a base",
    ],
  },
  Warehouse: {
    keycards: [],
    hostile: null,
    noteText: "No scientists, no radiation -- a small roadside stop in the same family as Oxum's Gas Station and Supermarket.",
    radiation: null,
    loot: ["Modest crate and barrel spawns -- a quick stop rather than a destination"],
  },
  "Water Well": {
    keycards: [],
    hostile: null,
    noteText: "No NPCs, no loot -- purely a landmark/water source, not worth a detour.",
    radiation: null,
    loot: ["No lootable crates or barrels -- just a water pump and barrel for refilling containers"],
  },
  Cave: {
    keycards: [],
    hostile: null,
    noteText: "No scientists in any size variant (Small/Medium/Large) -- one of the few guaranteed NPC-free loot spots.",
    radiation: null,
    loot: ["Barrels and crates scattered through tunnels, traps, and side rooms -- quality scales loosely with cave size"],
  },
  "Small Fishing Village": {
    keycards: [],
    hostile: null,
    noteText: "No keycard puzzle and no hostile scientists -- friendly NPCs actively prevent PvP on the docks.",
    radiation: null,
    loot: ["Basic crates and barrels", "Fish, boats, and a submarine for sale from the dock vendor", "On-site Recycler, no radiation"],
  },
  "Large Fishing Village": {
    keycards: [],
    hostile: null,
    noteText: "No keycard puzzle and no hostile scientists -- friendly NPCs actively prevent PvP on the docks.",
    radiation: null,
    loot: ["Basic crates and barrels, more spread out than the Small variant", "Fish, boats, and a submarine for sale from the dock vendor", "On-site Recycler, no radiation"],
  },
  "Fishing Village": {
    keycards: [],
    hostile: null,
    noteText: "No keycard puzzle and no hostile scientists -- friendly NPCs actively prevent PvP on the docks.",
    radiation: null,
    loot: ["Basic crates and barrels", "Fish, boats, and a submarine for sale from the dock vendor", "On-site Recycler, no radiation"],
  },
};

const CARD_MONUMENT_NAMES = [
  "Launch Site",
  "Airfield",
  "Military Tunnels",
  "Power Plant",
  "Water Treatment Plant",
  "Sewer Branch",
  "Train Yard",
  "Arctic Research Base",
  "Small Oil Rig",
  "Large Oil Rig",
  "Underwater Lab",
  "Satellite Dish",
  "Nuclear Missile Silo",
  "Harbor",
];

function monumentInfoFor(name) {
  if (MONUMENT_INFO[name]) return MONUMENT_INFO[name];
  const key = Object.keys(MONUMENT_INFO).find((k) => name.includes(k) || k.includes(name));
  return key ? MONUMENT_INFO[key] : null;
}

const KEYCARD_META = {
  green: { icon: "🟩", label: "Green Keycard", shortname: "keycard_green" },
  blue: { icon: "🟦", label: "Blue Keycard", shortname: "keycard_blue" },
  red: { icon: "🟥", label: "Red Keycard", shortname: "keycard_red" },
};

function keycardChipHtml(tier) {
  const meta = KEYCARD_META[tier];
  if (!meta) return "";
  return `<span class="keycard-chip ${tier}" data-tier="${tier}"><span class="keycard-chip-icon">${meta.icon}</span>${escapeHtml(meta.label)}</span>`;
}

function hydrateKeycardChipIcons(root) {
  root.querySelectorAll(".keycard-chip[data-tier]").forEach((chip) => {
    const meta = KEYCARD_META[chip.dataset.tier];
    if (!meta) return;
    getItemIcon(meta.shortname).then((src) => {
      if (!src) return;
      const iconEl = chip.querySelector(".keycard-chip-icon");
      if (!iconEl) return;
      iconEl.innerHTML = "";
      const img = document.createElement("img");
      img.src = src;
      img.alt = "";
      iconEl.appendChild(img);
    });
  });
}

function applyMapSettings() {
  const root = document.documentElement.style;
  for (const [key, cssVar] of Object.entries(MAP_SETTINGS_VARS)) {
    const value = state.mapSettings[key];
    if (value) root.setProperty(cssVar, value);
    else root.removeProperty(cssVar);
  }
}

async function saveMapSettings() {
  try {
    await invoke("set_map_settings", { settings: state.mapSettings });
  } catch (err) {
    showToast("Couldn't Save Map Colors", String(err));
  }
}

function refreshActiveMapMonuments() {
  const server = state.servers.get(state.activeServerId);
  if (server && state.activeServerTab === "map") renderMapMonuments(server);
}

function populateMonumentOverrideSelect() {
  const select = el("monument-override-select");
  select.innerHTML = "";
  for (const name of getKnownMonumentNames()) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    select.appendChild(opt);
  }
}

function renderMonumentOverrideList() {
  const list = el("monument-override-list");
  list.innerHTML = "";
  const entries = Object.entries(state.mapSettings.monument_colors).sort((a, b) => a[0].localeCompare(b[0]));
  if (entries.length === 0) {
    list.innerHTML = `<p class="empty-panel-hint">No monument color overrides yet.</p>`;
    return;
  }
  for (const [name, color] of entries) {
    const row = document.createElement("div");
    row.className = "monument-override-row";
    row.innerHTML = `<span class="swatch"></span><span class="name"></span><button class="icon-btn remove-btn" title="Remove">✕</button>`;
    row.querySelector(".swatch").style.background = color;
    row.querySelector(".name").textContent = name;
    row.querySelector(".remove-btn").addEventListener("click", async () => {
      delete state.mapSettings.monument_colors[name];
      renderMonumentOverrideList();
      await saveMapSettings();
      refreshActiveMapMonuments();
    });
    list.appendChild(row);
  }
}

async function loadItemsDictionary() {
  try {
    const res = await fetch("items.json");
    const data = await res.json();
    for (const [id, info] of Object.entries(data)) state.items.set(id, info);
  } catch (err) {
    console.warn("Failed to load items.json", err);
  }
}

function itemName(itemId) {
  const info = state.items.get(String(itemId));
  return info ? info.n : `Item #${itemId}`;
}

function itemShortname(itemId) {
  const info = state.items.get(String(itemId));
  return info ? info.s : null;
}

async function getItemIcon(shortname) {
  if (!shortname || !state.gameFolder) return null;
  if (state.iconCache.has(shortname)) return state.iconCache.get(shortname);
  const promise = invoke("get_item_icon", { shortname }).catch(() => null);
  state.iconCache.set(shortname, promise);
  const result = await promise;
  state.iconCache.set(shortname, result);
  return result;
}

async function getAvatar(steamId) {
  const key = String(steamId);
  if (state.avatarCache.has(key)) return state.avatarCache.get(key);
  const promise = invoke("get_avatar", { steamId: key }).catch(() => null);
  state.avatarCache.set(key, promise);
  const result = await promise;
  state.avatarCache.set(key, result);
  return result;
}

async function getSteamProfile(steamId) {
  const key = String(steamId);
  if (state.steamProfileCache.has(key)) return state.steamProfileCache.get(key);
  const promise = invoke("get_steam_profile", { steamId: key }).catch(() => null);
  state.steamProfileCache.set(key, promise);
  const result = await promise;
  state.steamProfileCache.set(key, result);
  return result;
}

async function refreshGameFolderStatus() {
  state.gameFolder = await invoke("get_game_folder").catch(() => null);
  updateGameFolderUI();
  if (!state.gameFolder) {
    state.detectedGameFolder = await invoke("detect_game_folder").catch(() => null);
    updateGameFolderUI();
  }
}

function updateGameFolderUI() {
  const statusEl = el("game-folder-status");
  const detectBtn = el("detect-game-folder-btn");
  if (state.gameFolder) {
    statusEl.textContent = `Icons from: ${state.gameFolder}`;
    statusEl.title = state.gameFolder;
    detectBtn.hidden = true;
  } else if (state.detectedGameFolder) {
    statusEl.textContent = "Rust install found nearby";
    statusEl.title = state.detectedGameFolder;
    detectBtn.hidden = false;
    detectBtn.textContent = "Use it";
  } else {
    statusEl.textContent = "Item icons: not configured";
    statusEl.title = "";
    detectBtn.hidden = false;
    detectBtn.textContent = "Auto-detect";
  }
}

async function applyGameFolder(path) {
  state.gameFolder = path;
  state.iconCache.clear();
  updateGameFolderUI();
  showToast("Item Icons Enabled", "Using your local Rust install for item icons.");
  const server = state.servers.get(state.activeServerId);
  if (server) renderDevices(server);
}

function relativeTime(unixSeconds) {
  if (!unixSeconds) return "";
  const diffMs = Date.now() - unixSeconds * 1000;
  const diffMin = Math.round(diffMs / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay}d ago`;
}

const el = (id) => document.getElementById(id);

function fmtPlaytime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

function isDirectImageUrl(url) {
  if (!url) return false;
  if (url.startsWith("data:image/")) return true;
  if (/imgur\.com\/(a|gallery)\//i.test(url)) return false;
  return /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(url);
}

function serverIconSrc(server) {
  const src = server.custom_icon || server.img;
  return isDirectImageUrl(src) ? src : null;
}

function serverInitial(name) {
  const trimmed = (name || "").trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : "?";
}

function maskServerName(name) {
  return state.streamerMode ? "Hidden Server" : name || "Unnamed Server";
}

function streamerAlias(steamId) {
  const key = String(steamId ?? "unknown");
  if (!state.streamerAliasMap.has(key)) {
    state.streamerAliasMap.set(key, `Player ${state.streamerAliasMap.size + 1}`);
  }
  return state.streamerAliasMap.get(key);
}

function maskPlayerName(steamId, name) {
  return state.streamerMode ? streamerAlias(steamId) : name;
}

function avatarInitial(name) {
  return state.streamerMode ? "👤" : serverInitial(name);
}

function applyStreamerModeToUI() {
  renderSidebar();
  const server = state.servers.get(state.activeServerId);
  if (!server) return;

  el("server-name").textContent = maskServerName(server.name);
  setHeaderIcon(server);

  if (state.activeServerTab === "team" && server.teamInfo) {
    renderTeamPanel(server.teamInfo);
    renderDeathLog(server);
  } else if (state.activeServerTab === "clan" && server.clanInfo) {
    renderClanPanel(server.clanInfo);
  } else if (state.activeServerTab === "map") {
    renderMapMarkers(server);
  }
  if (state.activeServerId) {
    loadTeamChat(state.activeServerId);
    loadClanChat(state.activeServerId);
  }
}

function buildIconFallbackEl(server) {
  const div = document.createElement("div");
  div.className = "icon-fallback";
  div.style.display = "flex";
  div.textContent = serverInitial(maskServerName(server.name));
  return div;
}

function buildServerIconEl(server) {
  const src = serverIconSrc(server);
  if (!src) return buildIconFallbackEl(server);

  const img = document.createElement("img");
  img.alt = "";
  img.onerror = () => img.replaceWith(buildIconFallbackEl(server));
  img.src = src;
  return img;
}

function setHeaderIcon(server) {
  const img = el("server-img");
  const fallback = el("server-img-fallback");
  fallback.textContent = serverInitial(maskServerName(server.name));

  const src = serverIconSrc(server);
  if (src) {
    img.style.display = "";
    fallback.style.display = "none";
    img.onerror = () => {
      img.style.display = "none";
      fallback.style.display = "flex";
    };
    img.src = src;
  } else {
    img.style.display = "none";
    img.removeAttribute("src");
    fallback.style.display = "flex";
  }
}

function unescapeDescription(desc) {
  return (desc || "").replace(/\\n/g, "\n");
}

const DISCORD_INVITE_RE = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg\/|discord(?:app)?\.com\/invite\/)([a-zA-Z0-9-]{2,32})/i;

function findDiscordInvite(server) {
  for (const text of [server.url, unescapeDescription(server.desc)]) {
    if (!text) continue;
    const match = DISCORD_INVITE_RE.exec(text);
    if (match) return `https://discord.gg/${match[1]}`;
  }
  return null;
}

async function openExternalUrl(url) {
  if (!/^https?:\/\//i.test(url)) {
    showToast("Couldn't Open Link", "Only http/https links can be opened.");
    return;
  }
  try {
    await window.__TAURI__.opener.openUrl(url);
  } catch (err) {
    showToast("Couldn't Open Link", String(err));
  }
}

function isDiscordUrl(url) {
  return !!url && DISCORD_INVITE_RE.test(url);
}

function normalizeUrl(url) {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function renderServerDescription(server) {
  const text = unescapeDescription(server.desc);
  const descEl = el("server-desc");
  const expandBtn = el("server-desc-expand-btn");
  descEl.textContent = text;

  const isTruncated = descEl.scrollWidth > descEl.clientWidth;
  const hasMultipleLines = text.includes("\n");
  expandBtn.hidden = !text || !(isTruncated || hasMultipleLines);
  expandBtn.onclick = () => openServerDescriptionModal(server, text);
}

function openServerDescriptionModal(server, text) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box server-desc-modal">
      <h2></h2>
      <div class="server-desc-full"></div>
      <div class="modal-actions">
        <button class="settings-btn" id="server-desc-close-btn">Close</button>
      </div>
    </div>
  `;
  overlay.querySelector("h2").textContent = server.name || "Server Description";
  overlay.querySelector(".server-desc-full").textContent = text;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#server-desc-close-btn").addEventListener("click", close);
}

function showToast(title, body) {
  const container = el("toast-container");
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.innerHTML = `<div class="title"></div><div class="body"></div>`;
  toast.querySelector(".title").textContent = title || "";
  toast.querySelector(".body").textContent = body || "";
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 6000);
}

async function refreshServers() {
  const servers = await invoke("list_servers");
  state.servers.clear();
  for (const s of servers) state.servers.set(s.id, s);
  renderSidebar();
  if (state.activeServerId && !state.servers.has(state.activeServerId)) {
    state.activeServerId = null;
    showNoServerView();
  }
}

function sortedServers() {
  const all = [...state.servers.values()];
  const orderIndex = new Map(state.serverOrder.map((id, i) => [id, i]));
  return all.sort((a, b) => {
    const ai = orderIndex.has(a.id) ? orderIndex.get(a.id) : -1;
    const bi = orderIndex.has(b.id) ? orderIndex.get(b.id) : -1;
    if (ai === -1 && bi === -1) return b.paired_at - a.paired_at;
    if (ai === -1) return -1;
    if (bi === -1) return 1;
    return ai - bi;
  });
}

function persistServerOrder() {
  const order = [...document.querySelectorAll("#server-list .server-item")].map((item) => item.dataset.serverId);
  state.serverOrder = order;
  invoke("set_server_order", { order }).catch((err) => showToast("Couldn't Save Server Order", String(err)));
}

function renderSidebar() {
  const list = el("server-list");
  list.innerHTML = "";
  const servers = sortedServers();

  el("empty-hint").hidden = servers.length !== 0;

  for (const server of servers) {
    const item = document.createElement("div");
    item.className = "server-item" + (server.id === state.activeServerId ? " active" : "");
    item.draggable = true;
    item.dataset.serverId = server.id;
    item.innerHTML = `
      <div class="server-item-text">
        <div class="server-item-name"></div>
        <div class="server-item-sub"></div>
      </div>
    `;
    item.insertBefore(buildServerIconEl(server), item.firstChild);
    item.querySelector(".server-item-name").textContent = maskServerName(server.name);
    item.querySelector(".server-item-sub").textContent = `${server.entities.length} device${server.entities.length === 1 ? "" : "s"}`;
    item.addEventListener("click", () => selectServer(server.id));

    item.addEventListener("dragstart", (e) => {
      item.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", server.id);
    });
    item.addEventListener("dragend", () => {
      item.classList.remove("dragging");
      persistServerOrder();
    });
    item.addEventListener("dragover", (e) => {
      e.preventDefault();
      const dragging = list.querySelector(".server-item.dragging");
      if (!dragging || dragging === item) return;
      const rect = item.getBoundingClientRect();
      const before = e.clientY - rect.top < rect.height / 2;
      list.insertBefore(dragging, before ? item : item.nextSibling);
    });

    list.appendChild(item);
  }
}

function showNoServerView() {
  stopServerStatusPolling();
  el("no-server-view").hidden = false;
  el("server-view").hidden = true;
}

const TOPBAR_TABS = ["dashboard", "monuments", "settings"];

function setActiveTopbarTab(name) {
  for (const tab of TOPBAR_TABS) {
    el(`${tab}-tab-btn`).classList.toggle("active", tab === name);
  }
  el("monuments-view").hidden = name !== "monuments";
  el("settings-view").hidden = name !== "settings";
  if (name !== "dashboard") {
    el("no-server-view").hidden = true;
    el("server-view").hidden = true;
  }
}

function showDashboardTab() {
  setActiveTopbarTab("dashboard");
  if (state.activeServerId) {
    el("server-view").hidden = false;
    el("no-server-view").hidden = true;
  } else {
    showNoServerView();
  }
}

function showMonumentsTab() {
  setActiveTopbarTab("monuments");
  renderMonumentsGrid();
}

function showSettingsTab() {
  setActiveTopbarTab("settings");
}

function openExitConfirm() {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box">
      <h2>Exit RustNotify?</h2>
      <p>
        This fully closes the app, including background pairing/alarm
        notifications. If you'd rather the titlebar X minimize to the system
        tray instead of closing, turn on "Close to tray" in Settings.
      </p>
      <label class="settings-checkbox">
        <input type="checkbox" id="dont-ask-exit-checkbox" />
        Don't ask again
      </label>
      <div class="modal-actions">
        <button class="settings-btn" id="exit-cancel-btn">Cancel</button>
        <button class="primary-btn" id="exit-confirm-btn">Exit</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#exit-cancel-btn").addEventListener("click", close);
  overlay.querySelector("#exit-confirm-btn").addEventListener("click", async () => {
    if (overlay.querySelector("#dont-ask-exit-checkbox").checked) {
      state.confirmBeforeExit = false;
      const cb = el("confirm-exit-checkbox");
      if (cb) cb.checked = false;
      await invoke("set_confirm_before_exit", { value: false }).catch(() => {});
    }
    await invoke("exit_app");
  });
}

function openOnboardingModal() {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box">
      <h2>Pull item icons from your Rust install?</h2>
      <p>
        RustNotify can read real in-game icons straight out of your local
        Rust game files -- keycards, alarms, switches, and other devices show
        their actual icon instead of a placeholder.
      </p>
      <p class="hint">
        This only reads image files already on your computer; nothing is
        uploaded anywhere. You can turn this on, off, or point it at a
        different folder anytime from Settings.
      </p>
      <div class="modal-actions">
        <button class="settings-btn" id="onboarding-skip-btn">Not now</button>
        <button class="settings-btn" id="onboarding-browse-btn">Choose folder...</button>
        <button class="primary-btn" id="onboarding-detect-btn">Auto-detect</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const finish = async () => {
    overlay.remove();
    await invoke("set_onboarding_seen").catch(() => {});
  };

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) finish();
  });
  overlay.querySelector("#onboarding-skip-btn").addEventListener("click", finish);

  overlay.querySelector("#onboarding-detect-btn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const found = state.detectedGameFolder || (await invoke("detect_game_folder"));
      if (!found) {
        showToast("Not Found", "Couldn't find a Rust install automatically. Try Choose Folder instead.");
        btn.disabled = false;
        return;
      }
      await invoke("set_game_folder", { path: found });
      await applyGameFolder(found);
      await finish();
    } catch (err) {
      showToast("Setup Failed", String(err));
      btn.disabled = false;
    }
  });

  overlay.querySelector("#onboarding-browse-btn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const picked = await invoke("pick_game_folder");
      if (picked) {
        await applyGameFolder(picked);
        await finish();
      }
    } catch (err) {
      showToast("Setup Failed", String(err));
    } finally {
      btn.disabled = false;
    }
  });
}

async function maybeShowOnboarding() {
  const seen = await invoke("get_onboarding_seen").catch(() => true);
  if (seen) return;
  const gameFolder = await invoke("get_game_folder").catch(() => null);
  if (gameFolder) {
    await invoke("set_onboarding_seen").catch(() => {});
    return;
  }
  openOnboardingModal();
}

async function selectServer(id) {
  state.activeServerId = id;
  state.mapZoom = 1;
  state.mapPanX = 0;
  state.mapPanY = 0;
  document.querySelectorAll(".server-tab").forEach((btn) => btn.classList.remove("tab-disabled"));
  renderSidebar();
  setActiveTopbarTab("dashboard");
  el("no-server-view").hidden = true;
  el("server-view").hidden = false;

  const server = state.servers.get(id);
  setHeaderIcon(server);
  el("server-name").textContent = maskServerName(server.name);
  renderServerDescription(server);

  const invite = findDiscordInvite(server);
  const discordBtn = el("discord-invite-btn");
  discordBtn.hidden = !invite;
  discordBtn.onclick = invite ? () => openExternalUrl(invite) : null;

  const websiteBtn = el("website-btn");
  const hasWebsite = !!server.url && !isDiscordUrl(server.url);
  websiteBtn.hidden = !hasWebsite;
  websiteBtn.onclick = hasWebsite ? () => openExternalUrl(normalizeUrl(server.url)) : null;

  el("server-meta").innerHTML = `<span>Connecting…</span>`;
  renderDevices(server);
  el("chat-messages").innerHTML = `<p class="empty-panel-hint">Loading team chat…</p>`;
  setServerTab("overview");

  try {
    await invoke("connect_server", { serverId: id });
  } catch (err) {
    el("server-meta").innerHTML = `<span style="color:var(--danger)">Failed to connect: ${escapeHtml(String(err))}</span>`;
    return;
  }

  loadServerStatus(id);
  startServerStatusPolling(id);
  loadTeamChat(id);
}

function setServerTab(tab) {
  state.activeServerTab = tab;
  document.querySelectorAll(".server-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  el("overview-panel").hidden = tab !== "overview";
  el("team-panel").hidden = tab !== "team";
  el("clan-panel").hidden = tab !== "clan";
  el("map-panel").hidden = tab !== "map";

  const serverId = state.activeServerId;
  if (!serverId) return;
  const server = state.servers.get(serverId);

  if (tab === "team") {
    if (server?.teamInfo) renderTeamPanel(server.teamInfo);
    else el("team-list").innerHTML = `<p class="empty-panel-hint">Loading team…</p>`;
    renderDeathLog(server);
    loadTeamInfo(serverId);
  } else if (tab === "clan") {
    if (server?.clanInfo) renderClanPanel(server.clanInfo);
    else el("clan-list").innerHTML = `<p class="empty-panel-hint">Loading clan…</p>`;
    loadClanInfo(serverId);
    loadClanChat(serverId);
  } else if (tab === "map") {
    if (server?.mapInfo) renderMap(server);
    loadMap(serverId);
    if (!server?.teamInfo) loadTeamInfo(serverId);
  }
}

function formatGameTime(time) {
  if (time == null || Number.isNaN(time)) return null;
  const normalized = ((time % 24) + 24) % 24;
  const totalMinutes = Math.round(normalized * 60);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function isDaytime(time, sunrise, sunset) {
  if (time == null || sunrise == null || sunset == null) return true;
  return time >= sunrise && time < sunset;
}

function renderServerOfflineState() {
  const list = el("devices-list");
  list.innerHTML = "";
  list.appendChild(
    buildEmptyStateCard("📡", "Server Offline", "Lost connection to the game server. Reconnecting automatically…"),
  );
}

function updateTabsAccessibility() {
  const server = state.servers.get(state.activeServerId);
  const offline = !!server?.offline;
  document.querySelectorAll(".server-tab").forEach((btn) => {
    btn.classList.toggle("tab-disabled", offline && btn.dataset.tab !== "overview");
  });
  if (offline && state.activeServerTab !== "overview") {
    setServerTab("overview");
  }
}

async function loadServerStatus(id) {
  try {
    const status = await invoke("get_server_status", { serverId: id });
    const server = state.servers.get(id);
    if (server) server.mapSize = status.info.map_size;
    if (state.activeServerId !== id) return;

    if (server?.offline) {
      server.offline = false;
      renderDevices(server);
      updateTabsAccessibility();
    }

    const info = status.info;
    const time = status.time;
    const timeStr = formatGameTime(time?.time);
    const timeIcon = isDaytime(time?.time, time?.sunrise, time?.sunset) ? "☀️" : "🌙";
    const players = `${info.players}/${info.max_players}`;
    el("server-meta").innerHTML = `
      <span><b>${players}</b> players</span>
      <span><b>${info.queued_players}</b> queued</span>
      <span>Map size <b>${info.map_size}</b></span>
      ${timeStr ? `<span>${timeIcon} <b>${timeStr}</b></span>` : ""}
    `;
  } catch (err) {
    if (state.activeServerId !== id) return;
    el("server-meta").innerHTML = `<span style="color:var(--danger)">${escapeHtml(String(err))}</span>`;

    const server = state.servers.get(id);
    if (server && !server.offline) {
      server.offline = true;
      renderServerOfflineState();
      updateTabsAccessibility();
    }
  }
}

function startServerStatusPolling(id) {
  stopServerStatusPolling();
  state.serverStatusInterval = setInterval(() => {
    if (state.activeServerId === id) loadServerStatus(id);
  }, SERVER_STATUS_POLL_MS);
}

function stopServerStatusPolling() {
  if (state.serverStatusInterval) {
    clearInterval(state.serverStatusInterval);
    state.serverStatusInterval = null;
  }
}

async function loadTeamInfo(serverId) {
  try {
    const teamInfo = await invoke("get_team_info", { serverId });
    const server = state.servers.get(serverId);
    if (server) server.teamInfo = teamInfo;
    if (state.activeServerId === serverId && state.activeServerTab === "team") {
      renderTeamPanel(teamInfo);
    }
    if (state.activeServerId === serverId && state.activeServerTab === "map" && server) {
      renderMapMarkers(server);
    }
  } catch (err) {
    if (state.activeServerId === serverId && state.activeServerTab === "team") {
      el("team-list").innerHTML = `<p class="empty-panel-hint">${escapeHtml(String(err))}</p>`;
    }
  }
}

function renderTeamPanel(teamInfo) {
  const list = el("team-list");
  list.innerHTML = "";

  if (!teamInfo || !teamInfo.members || teamInfo.members.length === 0) {
    list.innerHTML = `<p class="empty-panel-hint">You're not in a team, or your team has no other members.</p>`;
    return;
  }

  const sorted = [...teamInfo.members].sort((a, b) => {
    const aLeader = String(a.steam_id) === String(teamInfo.leader_steam_id);
    const bLeader = String(b.steam_id) === String(teamInfo.leader_steam_id);
    if (aLeader !== bLeader) return aLeader ? -1 : 1;
    if (!!a.is_online !== !!b.is_online) return a.is_online ? -1 : 1;
    return (a.name || "").localeCompare(b.name || "");
  });

  for (const member of sorted) {
    list.appendChild(buildTeamMemberCard(member, teamInfo));
  }
}

function buildTeamMemberCard(member, teamInfo) {
  const isLeader = String(member.steam_id) === String(teamInfo.leader_steam_id);

  const card = document.createElement("div");
  card.className = "team-member-card";
  card.innerHTML = `
    <div class="team-member-avatar">
      <span class="avatar-fallback"></span>
      <span class="team-member-status-dot"></span>
    </div>
    <div class="team-member-info">
      <div class="team-member-name-row">
        <span class="team-member-name"></span>
      </div>
      <div class="team-member-substatus"></div>
    </div>
  `;

  const displayName = maskPlayerName(member.steam_id, member.name || "Unknown");
  card.querySelector(".avatar-fallback").textContent = avatarInitial(member.name);
  card.querySelector(".team-member-status-dot").classList.toggle("online", !!member.is_online);
  card.querySelector(".team-member-name").textContent = displayName;

  if (isLeader) {
    const crown = document.createElement("span");
    crown.className = "team-member-crown";
    crown.textContent = "★";
    crown.title = "Team leader";
    card.querySelector(".team-member-name-row").appendChild(crown);
  }

  const sub = card.querySelector(".team-member-substatus");
  if (!member.is_alive) {
    sub.classList.add("dead");
    sub.textContent = `💀 Died ${relativeTime(member.death_time)}`;
  } else {
    sub.textContent = member.is_online ? "Online" : "Offline";
  }

  if (!state.streamerMode) {
    getAvatar(member.steam_id).then((url) => {
      if (!url) return;
      const avatarEl = card.querySelector(".team-member-avatar");
      const fallback = avatarEl.querySelector(".avatar-fallback");
      if (fallback) fallback.remove();
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      avatarEl.insertBefore(img, avatarEl.firstChild);
    });
  }

  return card;
}

function renderDeathLog(server) {
  const list = el("death-log-list");
  if (!list) return;
  list.innerHTML = "";

  const log = server?.death_log || [];
  if (log.length === 0) {
    list.innerHTML = `<p class="empty-panel-hint">No deaths logged yet.</p>`;
    return;
  }

  const sorted = [...log].sort((a, b) => b.time - a.time);
  for (const record of sorted) list.appendChild(buildDeathLogRow(record));
}

function buildDeathLogRow(record) {
  const row = document.createElement("div");
  row.className = "death-log-row";
  row.innerHTML = `
    <span class="death-log-name"></span>
    <span class="death-log-loc"></span>
    <span class="death-log-time"></span>
  `;
  row.querySelector(".death-log-name").textContent = maskPlayerName(record.steam_id, record.name || "Unknown");
  row.querySelector(".death-log-loc").textContent = `(${Math.round(record.x)}, ${Math.round(record.y)})`;
  row.querySelector(".death-log-time").textContent = relativeTime(record.time);
  return row;
}

async function loadClanInfo(serverId) {
  try {
    const clanInfo = await invoke("get_clan_info", { serverId });
    const server = state.servers.get(serverId);
    if (server) server.clanInfo = clanInfo;
    if (state.activeServerId === serverId && state.activeServerTab === "clan") {
      renderClanPanel(clanInfo);
    }
  } catch (err) {
    if (state.activeServerId !== serverId || state.activeServerTab !== "clan") return;

    if (String(err).includes("no_clan")) {
      renderClanPanel(null);
    } else {
      el("clan-list").innerHTML = `<p class="empty-panel-hint">${escapeHtml(String(err))}</p>`;
      el("clan-motd-box").hidden = true;
    }
  }
}

function buildEmptyStateCard(icon, title, hint) {
  const card = document.createElement("div");
  card.className = "empty-state-card";
  card.innerHTML = `<div class="empty-state-icon"></div><p></p><span class="hint"></span>`;
  card.querySelector(".empty-state-icon").textContent = icon;
  card.querySelector("p").textContent = title;
  card.querySelector(".hint").textContent = hint;
  return card;
}

function renderClanPanel(clanInfo) {
  const list = el("clan-list");
  const motdBox = el("clan-motd-box");
  list.innerHTML = "";

  if (!clanInfo || !clanInfo.members || clanInfo.members.length === 0) {
    motdBox.hidden = true;
    el("clan-chat-panel").hidden = true;
    el("clan-info-col").classList.add("clan-info-col-solo");
    list.appendChild(buildEmptyStateCard("🛡️", "Not in a clan", "Join or create a clan in-game to see it here."));
    return;
  }

  el("clan-chat-panel").hidden = false;
  el("clan-info-col").classList.remove("clan-info-col-solo");

  if (clanInfo.motd) {
    motdBox.hidden = false;
    el("clan-motd-text").textContent = clanInfo.motd;
  } else {
    motdBox.hidden = true;
  }

  const roleNames = new Map((clanInfo.roles || []).map((r) => [r.role_id, r.name]));
  const sorted = [...clanInfo.members].sort((a, b) => {
    if (!!a.online !== !!b.online) return a.online ? -1 : 1;
    return (roleNames.get(a.role_id) || "").localeCompare(roleNames.get(b.role_id) || "");
  });

  for (const member of sorted) {
    list.appendChild(buildClanMemberCard(member, roleNames));
  }
}

function buildClanMemberCard(member, roleNames) {
  const card = document.createElement("div");
  card.className = "team-member-card";
  card.innerHTML = `
    <div class="team-member-avatar">
      <span class="avatar-fallback">?</span>
      <span class="team-member-status-dot"></span>
    </div>
    <div class="team-member-info">
      <div class="team-member-name-row">
        <span class="team-member-name">Loading…</span>
      </div>
      <div class="team-member-substatus"></div>
    </div>
  `;

  card.querySelector(".team-member-status-dot").classList.toggle("online", !!member.online);

  const roleName = roleNames.get(member.role_id);
  card.querySelector(".team-member-substatus").textContent = [member.online ? "Online" : "Offline", roleName]
    .filter(Boolean)
    .join(" · ");

  getSteamProfile(member.steam_id).then((profile) => {
    const rawName = profile?.name || `Steam ID ${member.steam_id}`;
    const name = maskPlayerName(member.steam_id, rawName);
    card.querySelector(".team-member-name").textContent = name;
    card.querySelector(".avatar-fallback").textContent = avatarInitial(rawName);
    if (profile?.avatar && !state.streamerMode) {
      const avatarEl = card.querySelector(".team-member-avatar");
      const fallback = avatarEl.querySelector(".avatar-fallback");
      if (fallback) fallback.remove();
      const img = document.createElement("img");
      img.src = profile.avatar;
      img.alt = "";
      avatarEl.insertBefore(img, avatarEl.firstChild);
    }
  });

  return card;
}

function mapCoords(x, y, mapInfo, mapSize) {
  const margin = mapInfo.ocean_margin || 0;
  const diff = (mapInfo.width - margin * 2) / (mapSize || mapInfo.width);
  const pixelX = margin + x * diff;
  const pixelY = mapInfo.height - (margin + y * diff);
  return {
    leftPct: (pixelX / mapInfo.width) * 100,
    topPct: (pixelY / mapInfo.height) * 100,
  };
}

async function loadMap(serverId) {
  try {
    const mapInfo = await invoke("get_map", { serverId });
    const server = state.servers.get(serverId);
    if (server) server.mapInfo = mapInfo;
    if (state.activeServerId === serverId && state.activeServerTab === "map") {
      renderMap(server);
    }
    await refreshMapMarkers(serverId);
  } catch (err) {
    if (state.activeServerId === serverId && state.activeServerTab === "map") {
      el("map-status").hidden = false;
      el("map-status").textContent = String(err);
    }
  }
}

async function refreshMapMarkers(serverId) {
  try {
    const markers = await invoke("get_map_markers", { serverId });
    const server = state.servers.get(serverId);
    if (server) server.mapMarkers = markers;
    if (state.activeServerId === serverId && state.activeServerTab === "map") {
      renderMapMarkers(server);
    }
  } catch {

  }
}

function fitMapContainer(server) {
  if (!server?.mapInfo) return;
  const viewport = el("map-viewport");
  const container = el("map-container");
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  if (!vw || !vh) return;

  const aspect = server.mapInfo.width / server.mapInfo.height;
  let w = vw;
  let h = w / aspect;
  if (h > vh) {
    h = vh;
    w = h * aspect;
  }
  container.style.width = `${w}px`;
  container.style.height = `${h}px`;
}

function renderMap(server) {
  if (!server || !server.mapInfo) return;
  el("map-status").hidden = true;
  const img = el("map-image");
  img.src = server.mapInfo.image;
  fitMapContainer(server);
  applyMapTransform();
  renderMapGrid(server);
  renderMapMonuments(server);
  renderMapMarkers(server);
  renderMapPins(server);
}

function gridColumnLabel(i) {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

function renderMapGrid(server) {
  const grid = el("map-grid");
  grid.innerHTML = "";
  if (!state.mapSettings.show_grid || !server?.mapInfo || !server.mapSize) return;

  const { mapInfo, mapSize } = server;
  const margin = mapInfo.ocean_margin || 0;
  const diff = (mapInfo.width - margin * 2) / mapSize;
  const cols = Math.ceil(mapSize / MAP_GRID_CELL_SIZE);
  const rows = Math.ceil(mapSize / MAP_GRID_CELL_SIZE);
  const frag = document.createDocumentFragment();

  const gridLeftPct = (margin / mapInfo.width) * 100;
  const gridTopPct = (margin / mapInfo.height) * 100;
  const gridRightPct = ((margin + cols * MAP_GRID_CELL_SIZE * diff) / mapInfo.width) * 100;
  const gridBottomPct = ((margin + rows * MAP_GRID_CELL_SIZE * diff) / mapInfo.height) * 100;

  for (let i = 0; i <= cols; i++) {
    const px = margin + i * MAP_GRID_CELL_SIZE * diff;
    const line = document.createElement("div");
    line.className = "grid-line vertical";
    line.style.left = `${(px / mapInfo.width) * 100}%`;
    line.style.top = `${gridTopPct}%`;
    line.style.bottom = `${100 - gridBottomPct}%`;
    frag.appendChild(line);
  }
  for (let j = 0; j <= rows; j++) {
    const py = margin + j * MAP_GRID_CELL_SIZE * diff;
    const line = document.createElement("div");
    line.className = "grid-line horizontal";
    line.style.top = `${(py / mapInfo.height) * 100}%`;
    line.style.left = `${gridLeftPct}%`;
    line.style.right = `${100 - gridRightPct}%`;
    frag.appendChild(line);
  }
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const px = margin + i * MAP_GRID_CELL_SIZE * diff;
      const py = margin + j * MAP_GRID_CELL_SIZE * diff;
      const label = document.createElement("div");
      label.className = "grid-cell-label";
      label.style.left = `${(px / mapInfo.width) * 100}%`;
      label.style.top = `${(py / mapInfo.height) * 100}%`;
      label.textContent = `${gridColumnLabel(i)}${j}`;
      frag.appendChild(label);
    }
  }
  grid.appendChild(frag);
}

function monumentLabel(token) {
  const cleaned = (token.split("/").pop() || token)
    .replace(/\.(prefab|prefeb)$/i, "")
    .replace(/_display_name$/i, "")
    .toLowerCase();

  const squashed = cleaned.replace(/[_\s-]+/g, "");

  for (const [keyword, name] of MONUMENT_KEYWORDS) {
    if (cleaned.includes(keyword) || squashed.includes(keyword.replace(/[_\s-]+/g, ""))) return name;
  }

  return cleaned
    .replace(/^(monument_|building_)/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s*\d+\s*$/, "")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase()) || "Monument";
}

function getKnownMonumentNames() {
  return [...new Set(MONUMENT_KEYWORDS.map(([, name]) => name))].sort();
}

function renderMapMonuments(server) {
  const container = el("map-monuments");
  container.innerHTML = "";
  if (!server?.mapInfo?.monuments) return;

  const frag = document.createDocumentFragment();
  for (const monument of server.mapInfo.monuments) {
    if (!monument.token) continue;
    if (monument.token.toLowerCase().includes("moonpool")) continue;
    const name = monumentLabel(monument.token);

    const isTunnel = name.startsWith("Train Tunnel");
    if (isTunnel ? !state.mapSettings.show_train_tunnels : !state.mapSettings.show_monuments) continue;
    const { leftPct, topPct } = mapCoords(monument.x, monument.y, server.mapInfo, server.mapSize);
    const label = document.createElement("div");
    label.className = "monument-label" + (isTunnel ? " tunnel" : "");
    label.style.left = `${leftPct}%`;
    label.style.top = `${topPct}%`;

    const override = state.mapSettings.monument_colors[name];
    if (override) {
      label.style.setProperty("--monument-text-override", override);
      label.style.setProperty("--monument-dot-override", override);
    }

    label.innerHTML = `<span class="dot"></span><span class="name">${escapeHtml(name)}</span>`;
    label.addEventListener("click", () => openMonumentInfoModal(name));
    frag.appendChild(label);
  }
  container.appendChild(frag);
}

function buildInfoSection(label, bodyHtml) {
  const section = document.createElement("div");
  section.className = "info-section";
  section.innerHTML = `<h3 class="info-section-label">${escapeHtml(label)}</h3><div class="info-section-body">${bodyHtml}</div>`;
  return section;
}

function openMonumentInfoModal(name) {
  const info = monumentInfoFor(name);

  const hasPower = !!(info && info.power);

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box monument-modal">
      <h2></h2>
      ${
        hasPower
          ? `<div class="monument-tabs">
        <button class="monument-tab active" data-tab="run" type="button">Card Run</button>
        <button class="monument-tab" data-tab="power" type="button">Power &amp; New Additions</button>
      </div>`
          : ""
      }
      <div class="monument-tab-panel" data-panel="run">
        <div class="monument-status"></div>
        <div class="monument-keycards"></div>
        <div class="monument-loot"></div>
      </div>
      ${
        hasPower
          ? `<div class="monument-tab-panel" data-panel="power" hidden>
        <div class="monument-power"></div>
      </div>`
          : ""
      }
      <div class="modal-actions">
        <button class="settings-btn" id="monument-close-btn">Close</button>
      </div>
    </div>
  `;
  overlay.querySelector("h2").textContent = name;

  const statusEl = overlay.querySelector(".monument-status");
  if (!info) {
    statusEl.remove();
    overlay.querySelector(".monument-keycards").remove();
    overlay.querySelector(".monument-loot").textContent = "No detailed info available for this monument yet.";
  } else {
    const statusRows = [];
    if (info.safeZone) {
      statusRows.push(`<span class="monument-badge safe">🛡️ Safe Zone</span>`);
    } else if (info.hostile) {
      statusRows.push(`<span class="monument-badge hostile">⚔️ Hostile</span> ${escapeHtml(info.hostile)}`);
    } else if (info.noteText) {
      statusRows.push(`<span class="monument-badge clear">✅ No Scientists</span> ${escapeHtml(info.noteText)}`);
    }
    if (!info.safeZone && info.radiation) {
      const levelLabel = info.radiation.level.charAt(0).toUpperCase() + info.radiation.level.slice(1);
      statusRows.push(
        `<span class="monument-badge radiation">☢️ ${levelLabel} Radiation</span> ${escapeHtml(info.radiation.protection)}`,
      );
    }
    if (statusRows.length === 0) {
      statusEl.remove();
    } else {
      statusEl.innerHTML = statusRows.map((row) => `<div class="monument-status-row">${row}</div>`).join("");
    }

    const keycardsEl = overlay.querySelector(".monument-keycards");
    if (info.keycards && info.keycards.length > 0) {
      keycardsEl.innerHTML = info.keycards.map((tier) => keycardChipHtml(tier)).join("");
      if (keycardsEl.children.length === 0) keycardsEl.remove();
      else hydrateKeycardChipIcons(keycardsEl);
    } else {
      keycardsEl.remove();
    }

    const lootEl = overlay.querySelector(".monument-loot");
    lootEl.innerHTML = "";
    if (info.access) {
      lootEl.appendChild(buildInfoSection("Access", `<p>${escapeHtml(info.access)}</p>`));
    }
    if (info.scientistLocations && info.scientistLocations.length > 0) {
      const items = info.scientistLocations.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
      lootEl.appendChild(buildInfoSection("Scientist Locations", `<ul class="info-bullet-list">${items}</ul>`));
    }
    if (info.loot && info.loot.length > 0) {
      const items = info.loot.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
      lootEl.appendChild(buildInfoSection("Loot", `<ul class="info-bullet-list">${items}</ul>`));
    }
  }

  if (hasPower) {
    const powerEl = overlay.querySelector(".monument-power");
    powerEl.innerHTML = "";
    if (info.power.how) {
      powerEl.appendChild(buildInfoSection("How to Activate", `<p>${escapeHtml(info.power.how)}</p>`));
    }
    powerEl.appendChild(buildInfoSection("Effect", `<p>${escapeHtml(info.power.effect)}</p>`));

    const tabBtns = overlay.querySelectorAll(".monument-tab");
    const tabPanels = overlay.querySelectorAll(".monument-tab-panel");
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
        tabPanels.forEach((panel) => {
          panel.hidden = panel.dataset.panel !== btn.dataset.tab;
        });
      });
    });
  }

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#monument-close-btn").addEventListener("click", close);
}

function mainImageRef(info) {
  if (!info || !info.mainImage) return null;
  if (typeof info.mainImage === "string") return { src: info.mainImage, credit: null, creditUrl: null };
  return info.mainImage;
}

function imageCreditHtml(img) {
  if (!img || !img.credit) return "";
  const label = `📷 ${escapeHtml(img.credit)}`;
  return img.creditUrl
    ? `<a class="image-credit" href="${escapeHtml(img.creditUrl)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`
    : `<span class="image-credit">${label}</span>`;
}

function openImageLightbox(src, label, img) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay lightbox-overlay";
  overlay.innerHTML = `
    <figure>
      <img src="${escapeHtml(src)}" alt="" />
      ${label || (img && img.credit) ? `<figcaption>${label ? escapeHtml(label) : ""}${imageCreditHtml(img)}</figcaption>` : ""}
    </figure>
  `;
  document.body.appendChild(overlay);
  overlay.addEventListener("click", () => overlay.remove());
}

function monumentCardImageSrc(info) {
  if (!state.showMonumentImages) return null;
  const ref = mainImageRef(info);
  return ref ? ref.src : null;
}

function renderMonumentsGrid() {
  const grid = el("monuments-grid");
  grid.innerHTML = "";
  for (const name of CARD_MONUMENT_NAMES) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "monument-grid-card";
    const url = monumentCardImageSrc(monumentInfoFor(name));
    card.innerHTML = `
      <div class="monument-grid-card-image">
        ${url ? `<img src="${escapeHtml(url)}" alt="" />` : `<span class="monument-grid-card-placeholder">🗺️</span>`}
      </div>
      <span class="monument-grid-card-name">${escapeHtml(name)}</span>
    `;
    if (url) {
      card.querySelector("img").addEventListener("error", (e) => {
        e.target.replaceWith(Object.assign(document.createElement("span"), { className: "monument-grid-card-placeholder", textContent: "🗺️" }));
      });
    }
    card.addEventListener("click", () => openWalkthroughModal(name));
    grid.appendChild(card);
  }
}

function buildRailFacts(info, mode) {
  const rows = [];
  if (mode === "run") {
    if (info.keycards && info.keycards.length > 0) {
      const chips = info.keycards.map((tier) => keycardChipHtml(tier)).join("");
      if (chips) rows.push({ label: "Keycards", value: chips });
    }
    if (info.hostile) rows.push({ label: "Hostiles", value: escapeHtml(info.hostile) });
    if (info.radiation && info.radiation.protection) {
      const level = info.radiation.level ? info.radiation.level.charAt(0).toUpperCase() + info.radiation.level.slice(1) : "";
      rows.push({ label: level ? `${level} Radiation` : "Radiation", value: escapeHtml(info.radiation.protection) });
    }
    if (info.access) rows.push({ label: "Access", value: escapeHtml(info.access) });
  } else if (mode === "power" && info.power) {
    if (info.power.how) rows.push({ label: "How to Activate", value: escapeHtml(info.power.how) });
    if (info.power.effect) rows.push({ label: "Effect", value: escapeHtml(info.power.effect) });
  }
  return rows.map((r) => `<div class="walkthrough-rail-fact"><div class="walkthrough-rail-fact-label">${r.label}</div><div class="walkthrough-rail-fact-value">${r.value}</div></div>`).join("");
}

function buildReferenceRailPanel(panelEl, name, info, steps, mainRef, factsMode) {
  panelEl.innerHTML = `
    <div class="walkthrough-modal-body">
      <aside class="walkthrough-rail">
        ${mainRef ? `<div class="walkthrough-rail-hero"><img src="${escapeHtml(mainRef.src)}" alt="" /></div>` : ""}
        <div class="walkthrough-rail-facts">${buildRailFacts(info || {}, factsMode)}</div>
      </aside>
      <div class="walkthrough-article"></div>
    </div>
  `;
  hydrateKeycardChipIcons(panelEl);

  if (mainRef) {
    panelEl.querySelector(".walkthrough-rail-hero img").addEventListener("click", () => openImageLightbox(mainRef.src, name, mainRef));
  }

  const article = panelEl.querySelector(".walkthrough-article");
  steps.forEach((step, i) => {
    const stepEl = document.createElement("div");
    stepEl.className = "walkthrough-article-step";
    stepEl.innerHTML = `
      <div class="walkthrough-article-step-head">
        <span class="walkthrough-article-step-num">${String(i + 1).padStart(2, "0")}</span>
        <h4>${escapeHtml(step.title)}</h4>
      </div>
      <p>${escapeHtml(step.text)}</p>
    `;
    article.appendChild(stepEl);
  });
}

function openWalkthroughModal(name) {
  const info = monumentInfoFor(name);
  const steps = (info && info.walkthrough) || [];
  const powerSteps = (info && info.powerWalkthrough) || [];
  const hasPowerWalkthrough = powerSteps.length > 0;

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";

  const close = () => {
    overlay.remove();
    renderMonumentsGrid();
  };

  if (steps.length === 0) {
    overlay.innerHTML = `
      <div class="modal-box walkthrough-modal walkthrough-modal-empty">
        <div class="walkthrough-modal-header">
          <h2></h2>
          <button type="button" class="walkthrough-modal-close" id="walkthrough-close-btn" title="Close">✕</button>
        </div>
        <div class="walkthrough-empty-body">
          <p class="empty-panel-hint">No walkthrough written yet for this monument.</p>
        </div>
      </div>
    `;
    overlay.querySelector("h2").textContent = name;
    document.body.appendChild(overlay);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector("#walkthrough-close-btn").addEventListener("click", close);
    return;
  }

  overlay.innerHTML = `
    <div class="modal-box walkthrough-modal">
      <div class="walkthrough-modal-header">
        <h2></h2>
        <button type="button" class="walkthrough-modal-close" id="walkthrough-close-btn" title="Close">✕</button>
      </div>
      ${
        hasPowerWalkthrough
          ? `<div class="monument-tabs walkthrough-tabs">
        <button type="button" class="monument-tab active" data-tab="walkthrough">Walkthrough</button>
        <button type="button" class="monument-tab" data-tab="power">${escapeHtml(info.powerWalkthroughLabel || "Power & New Additions")}</button>
      </div>`
          : ""
      }
      <div class="walkthrough-tab-panel" data-panel="walkthrough"></div>
      ${hasPowerWalkthrough ? `<div class="walkthrough-tab-panel" data-panel="power" hidden></div>` : ""}
    </div>
  `;
  overlay.querySelector("h2").textContent = name;

  const mainRef = state.showMonumentImages ? mainImageRef(info) : null;
  buildReferenceRailPanel(overlay.querySelector('.walkthrough-tab-panel[data-panel="walkthrough"]'), name, info, steps, mainRef, "run");

  if (hasPowerWalkthrough) {
    buildReferenceRailPanel(overlay.querySelector('.walkthrough-tab-panel[data-panel="power"]'), name, info, powerSteps, null, "power");

    const tabBtns = overlay.querySelectorAll(".monument-tab");
    const tabPanels = overlay.querySelectorAll(".walkthrough-tab-panel");
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
        tabPanels.forEach((panel) => {
          panel.hidden = panel.dataset.panel !== btn.dataset.tab;
        });
      });
    });
  }

  document.body.appendChild(overlay);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#walkthrough-close-btn").addEventListener("click", close);
}

function renderMapMarkers(server) {
  const container = el("map-markers");
  container.innerHTML = "";
  if (!server || !server.mapInfo) return;

  if (state.mapSettings.show_team && server.teamInfo?.members) {
    for (const member of server.teamInfo.members) {
      if (!member.is_online) continue;
      container.appendChild(buildMapPlayerMarker(member, server));
    }
  }

  if (server.mapMarkers) {
    for (const marker of server.mapMarkers) {
      if (marker.type === 1 || marker.type === 0) continue;
      if (marker.type === 7) {
        container.appendChild(buildMapRadiusMarker(marker, server));
      } else {
        const el = buildMapEventMarker(marker, server);
        if (el) container.appendChild(el);
      }
    }
  }
}

function renderMapPins(server) {
  const container = el("map-pins");
  container.innerHTML = "";
  if (!server || !server.mapInfo) return;

  for (const pin of server.custom_pins || []) {
    container.appendChild(buildMapPinMarker(pin, server));
  }
}

function buildMapPinMarker(pin, server) {
  const marker = document.createElement("div");
  marker.className = "map-pin-marker";
  marker.title = pin.label;

  const { leftPct, topPct } = mapCoords(pin.x, pin.y, server.mapInfo, server.mapSize);
  marker.style.left = `${leftPct}%`;
  marker.style.top = `${topPct}%`;
  marker.innerHTML = `
    <span class="map-pin-dot">📍</span>
    <span class="map-pin-tag">
      <span class="map-pin-label"></span>
      <button class="map-pin-remove" type="button" title="Remove pin">×</button>
    </span>
  `;
  marker.querySelector(".map-pin-label").textContent = pin.label;

  marker.querySelector(".map-pin-remove").addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await invoke("remove_custom_pin", { serverId: server.id, pinId: pin.id });
      server.custom_pins = (server.custom_pins || []).filter((p) => p.id !== pin.id);
      renderMapPins(server);
    } catch (err) {
      showToast("Couldn't Remove Pin", String(err));
    }
  });

  return marker;
}

function worldCoordsFromMapClick(clientX, clientY, server) {
  const container = el("map-container");
  const rect = container.getBoundingClientRect();
  const mapInfo = server.mapInfo;
  const margin = mapInfo.ocean_margin || 0;
  const diff = (mapInfo.width - margin * 2) / (server.mapSize || mapInfo.width);

  const pixelX = ((clientX - rect.left) / rect.width) * mapInfo.width;
  const pixelY = ((clientY - rect.top) / rect.height) * mapInfo.height;
  return {
    x: (pixelX - margin) / diff,
    y: (mapInfo.height - pixelY - margin) / diff,
  };
}

function setAddingPinMode(on) {
  state.addingPin = on;
  el("map-add-pin-btn").classList.toggle("active", on);
  el("map-container").classList.toggle("placing-pin", on);
}

function openAddPinModal(server, x, y) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box">
      <h2>Add Map Pin</h2>
      <form id="add-pin-form">
        <input type="text" id="add-pin-label-input" placeholder="Pin label..." maxlength="60" autocomplete="off" />
        <div class="modal-actions">
          <button type="button" class="settings-btn" id="add-pin-cancel-btn">Cancel</button>
          <button type="submit" class="primary-btn">Add Pin</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#add-pin-cancel-btn").addEventListener("click", close);

  const input = overlay.querySelector("#add-pin-label-input");
  input.focus();

  overlay.querySelector("#add-pin-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const label = input.value.trim();
    if (!label) return;
    try {
      const pin = await invoke("add_custom_pin", { serverId: server.id, x, y, label });
      server.custom_pins = [...(server.custom_pins || []), pin];
      renderMapPins(server);
      close();
    } catch (err) {
      showToast("Couldn't Add Pin", String(err));
    }
  });
}

function openCustomIconModal(server) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box custom-icon-modal">
      <h2>Server Icon</h2>
      <div class="custom-icon-preview">
        <img alt="" />
        <div class="icon-fallback"></div>
      </div>
      <form id="custom-icon-url-form">
        <input type="text" id="custom-icon-url-input" placeholder="https://example.com/icon.png" autocomplete="off" />
        <button type="submit" class="settings-btn">Use URL</button>
      </form>
      <button id="custom-icon-browse-btn" class="settings-btn">Choose local file…</button>
      <button id="custom-icon-reset-btn" class="settings-btn">Reset to default</button>
      <div class="modal-actions">
        <button class="settings-btn" id="custom-icon-close-btn">Close</button>
      </div>
    </div>
  `;

  const previewImg = overlay.querySelector(".custom-icon-preview img");
  const previewFallback = overlay.querySelector(".custom-icon-preview .icon-fallback");
  const updatePreview = () => {
    const src = serverIconSrc(server);
    if (src) {
      previewImg.src = src;
      previewImg.style.display = "";
      previewFallback.style.display = "none";
    } else {
      previewImg.style.display = "none";
      previewFallback.style.display = "flex";
      previewFallback.textContent = serverInitial(maskServerName(server.name));
    }
  };
  updatePreview();

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#custom-icon-close-btn").addEventListener("click", close);

  async function saveIcon(icon) {
    try {
      await invoke("set_server_custom_icon", { serverId: server.id, icon });
      server.custom_icon = icon;
      updatePreview();
      renderSidebar();
      if (state.activeServerId === server.id) setHeaderIcon(server);
    } catch (err) {
      showToast("Couldn't Save Icon", String(err));
    }
  }

  overlay.querySelector("#custom-icon-url-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = overlay.querySelector("#custom-icon-url-input").value.trim();
    if (!url) return;
    if (!isDirectImageUrl(url)) {
      showToast("Invalid Image URL", "Must be a direct link to a .png, .jpg, .gif, .webp, .bmp, or .svg image.");
      return;
    }
    await saveIcon(url);
  });

  overlay.querySelector("#custom-icon-browse-btn").addEventListener("click", async () => {
    try {
      const dataUrl = await invoke("pick_custom_icon_file");
      if (dataUrl) await saveIcon(dataUrl);
    } catch (err) {
      showToast("Couldn't Load Image", String(err));
    }
  });

  overlay.querySelector("#custom-icon-reset-btn").addEventListener("click", () => saveIcon(null));
}

function buildMapPlayerMarker(member, server) {
  const marker = document.createElement("div");
  marker.className = "map-player-marker" + (member.is_alive ? "" : " dead");
  const displayName = maskPlayerName(member.steam_id, member.name || "Unknown");
  marker.title = `${displayName}${member.is_alive ? "" : " (dead)"}`;

  const { leftPct, topPct } = mapCoords(member.x, member.y, server.mapInfo, server.mapSize);
  marker.style.left = `${leftPct}%`;
  marker.style.top = `${topPct}%`;
  marker.textContent = avatarInitial(member.name);

  if (!state.streamerMode) {
    getAvatar(member.steam_id).then((url) => {
      if (!url) return;
      marker.textContent = "";
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      marker.appendChild(img);
    });
  }

  return marker;
}

function buildMapEventMarker(marker, server) {
  const meta = MAP_MARKER_META[marker.type];
  if (!meta) return null;

  const el = document.createElement("div");
  el.className = `map-event-marker ${meta.cls}`;
  el.textContent = meta.icon;
  el.title = marker.name || meta.label;

  const { leftPct, topPct } = mapCoords(marker.x, marker.y, server.mapInfo, server.mapSize);
  el.style.left = `${leftPct}%`;
  el.style.top = `${topPct}%`;

  if (marker.type === 3) {

    el.addEventListener("click", () => openVendingMachineModal(marker));
  }

  return el;
}

function buildVendingItemBox(itemId, quantity, isBlueprint) {
  const box = document.createElement("div");
  box.className = "vending-item";
  const name = itemName(itemId);
  box.title = name + (isBlueprint ? " (Blueprint)" : "");

  const iconWrap = document.createElement("span");
  iconWrap.className = "vending-item-icon";
  box.appendChild(iconWrap);

  const qty = document.createElement("span");
  qty.className = "vending-item-qty";
  qty.textContent = `x${quantity}`;
  box.appendChild(qty);

  getItemIcon(itemShortname(itemId)).then((src) => {
    if (!src) return;
    const img = document.createElement("img");
    img.src = src;
    img.alt = name;
    iconWrap.appendChild(img);
  });

  return box;
}

function buildVendingOrderRow(order) {
  const row = document.createElement("div");
  row.className = "vending-order-row" + (order.amount_in_stock === 0 ? " out-of-stock" : "");

  row.appendChild(buildVendingItemBox(order.item_id, order.quantity, order.item_is_blueprint));

  const arrow = document.createElement("span");
  arrow.className = "vending-arrow";
  arrow.textContent = "→";
  row.appendChild(arrow);

  row.appendChild(buildVendingItemBox(order.currency_id, order.cost_per_item, order.currency_is_blueprint));

  const stock = document.createElement("span");
  stock.className = "vending-stock";
  stock.textContent = order.amount_in_stock === 0 ? "Out of stock" : `${order.amount_in_stock} in stock`;
  row.appendChild(stock);

  return row;
}

function openVendingMachineModal(marker) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box vending-modal">
      <h2></h2>
      <div class="vending-orders"></div>
      <div class="modal-actions">
        <button class="settings-btn" id="vending-close-btn">Close</button>
      </div>
    </div>
  `;
  overlay.querySelector("h2").textContent = marker.name || "Vending Machine";

  const ordersEl = overlay.querySelector(".vending-orders");
  const orders = marker.sell_orders || [];
  if (orders.length === 0) {
    ordersEl.innerHTML = `<p class="empty-panel-hint">No listings.</p>`;
  } else {
    for (const order of orders) ordersEl.appendChild(buildVendingOrderRow(order));
  }

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#vending-close-btn").addEventListener("click", close);
}

function buildMapRadiusMarker(marker, server) {
  const el = document.createElement("div");
  el.className = "map-radius-marker";
  el.title = marker.name || "Radiation Zone";

  const { leftPct, topPct } = mapCoords(marker.x, marker.y, server.mapInfo, server.mapSize);
  el.style.left = `${leftPct}%`;
  el.style.top = `${topPct}%`;

  const margin = server.mapInfo.ocean_margin || 0;
  const diff = (server.mapInfo.width - margin * 2) / (server.mapSize || server.mapInfo.width);
  const diameterPct = ((marker.radius * diff * 2) / server.mapInfo.width) * 100;
  el.style.width = `${diameterPct}%`;
  el.style.height = `${diameterPct}%`;

  const color = marker.color1;
  el.style.background = color
    ? `rgba(${Math.round(color.x * 255)}, ${Math.round(color.y * 255)}, ${Math.round(color.z * 255)}, ${(marker.alpha || color.w || 0.3) * 0.5})`
    : "rgba(180, 74, 74, 0.25)";

  return el;
}

function clampMapPan() {
  const viewport = el("map-viewport");
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  if (!vw || !vh) return;
  const cw = vw * state.mapZoom;
  const ch = vh * state.mapZoom;
  const minX = Math.min(0, vw - cw);
  const minY = Math.min(0, vh - ch);
  state.mapPanX = clamp(state.mapPanX, minX, 0);
  state.mapPanY = clamp(state.mapPanY, minY, 0);
}

function gridLabelFontPx(zoom) {

  const screenPx = clamp(5 + zoom * 0.9, 5, 10);
  return screenPx / zoom;
}

function applyMapTransform() {
  clampMapPan();
  const inner = el("map-container");
  inner.style.transform = `translate(${state.mapPanX}px, ${state.mapPanY}px) scale(${state.mapZoom})`;
  inner.style.setProperty("--map-zoom", state.mapZoom);
  inner.style.setProperty("--grid-label-font", `${gridLabelFontPx(state.mapZoom)}px`);
}

function setMapZoom(newZoom, anchorClientX, anchorClientY) {
  const viewport = el("map-viewport");
  const rect = viewport.getBoundingClientRect();
  const mx = (anchorClientX ?? rect.left + rect.width / 2) - rect.left;
  const my = (anchorClientY ?? rect.top + rect.height / 2) - rect.top;
  const oldZoom = state.mapZoom;
  newZoom = clamp(newZoom, MAP_MIN_ZOOM, MAP_MAX_ZOOM);
  if (newZoom === oldZoom) return;

  const contentX = (mx - state.mapPanX) / oldZoom;
  const contentY = (my - state.mapPanY) / oldZoom;
  state.mapZoom = newZoom;
  state.mapPanX = mx - contentX * newZoom;
  state.mapPanY = my - contentY * newZoom;
  applyMapTransform();
}

function resetMapView() {
  state.mapZoom = 1;
  state.mapPanX = 0;
  state.mapPanY = 0;
  applyMapTransform();
}

const DEVICE_GRID_COLS = 4;
const DEVICE_GRID_MIN_SPAN = 1;
const DEVICE_GRID_MAX_SPAN = 4;

function defaultTileSize(entityType) {

  return entityType === 3 ? { w: 2, h: 2 } : { w: 1, h: 1 };
}

function tileFootprint(entity) {
  const { w: defaultW, h: defaultH } = defaultTileSize(entity.entity_type);
  return {
    col: entity.grid_col ?? null,
    row: entity.grid_row ?? null,
    w: clamp(entity.grid_w ?? defaultW, DEVICE_GRID_MIN_SPAN, DEVICE_GRID_MAX_SPAN),
    h: clamp(entity.grid_h ?? defaultH, DEVICE_GRID_MIN_SPAN, DEVICE_GRID_MAX_SPAN),
  };
}

function rectsOverlap(a, b) {
  return a.col < b.col + b.w && a.col + a.w > b.col && a.row < b.row + b.h && a.row + a.h > b.row;
}

function findFreeSlot(placed, w, h) {
  for (let row = 0; ; row++) {
    for (let col = 0; col <= DEVICE_GRID_COLS - w; col++) {
      const candidate = { col, row, w, h };
      if (!placed.some((p) => rectsOverlap(candidate, p))) return { col, row };
    }
  }
}

function layoutDevices(entities) {
  const footprints = new Map();
  const placed = [];
  const newlyPlaced = [];

  for (const entity of entities) {
    const footprint = tileFootprint(entity);
    if (footprint.col === null || footprint.row === null) {
      const slot = findFreeSlot(placed, footprint.w, footprint.h);
      footprint.col = slot.col;
      footprint.row = slot.row;
      newlyPlaced.push({
        entity_id: entity.entity_id,
        grid_col: footprint.col,
        grid_row: footprint.row,
        grid_w: footprint.w,
        grid_h: footprint.h,
      });
    }

    entity.grid_col = footprint.col;
    entity.grid_row = footprint.row;
    entity.grid_w = footprint.w;
    entity.grid_h = footprint.h;

    placed.push(footprint);
    footprints.set(entity.entity_id, footprint);
  }

  return { footprints, newlyPlaced };
}

async function persistDeviceLayout(serverId, updates) {
  if (updates.length === 0) return;
  try {
    await invoke("set_device_layout", { serverId, updates });
  } catch (err) {
    showToast("Couldn't Save Layout", String(err));
  }
}

function renderDevices(server) {
  const list = el("devices-list");
  list.innerHTML = "";
  if (server.entities.length === 0) {
    list.innerHTML = `<p class="empty-panel-hint">No smart devices paired yet. Pair a Smart Switch or Smart Alarm from the in-game Rust+ menu.</p>`;
    return;
  }

  const { footprints, newlyPlaced } = layoutDevices(server.entities);
  for (const entity of server.entities) {
    list.appendChild(buildDeviceRow(server, entity, footprints.get(entity.entity_id)));
  }
  persistDeviceLayout(server.id, newlyPlaced);
}

function formatKeybind(str) {
  if (!str) return "";
  return str
    .split("+")
    .map((part) => {
      if (part === "Control") return "Ctrl";
      if (part === "Super") return "Win";
      if (part.startsWith("Key")) return part.slice(3);
      if (part.startsWith("Digit")) return part.slice(5);
      if (part.startsWith("Numpad")) return `Num ${part.slice(6)}`;
      return part;
    })
    .join(" + ");
}

const MODIFIER_KEY_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "MetaLeft",
  "MetaRight",
]);

function openKeybindModal(server, entity, buttonEl) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box keybind-modal">
      <h2>Set Hotkey</h2>
      <p class="hint">
        Press a key combination (must include Ctrl, Alt, or Shift) to toggle
        "${escapeHtml(entity.name || "this switch")}" from anywhere -- even while the game is focused.
      </p>
      <div class="keybind-capture" tabindex="0">Click here, then press keys…</div>
      <div class="modal-actions">
        <button class="settings-btn" id="keybind-clear-btn">Clear Hotkey</button>
        <button class="settings-btn" id="keybind-cancel-btn">Cancel</button>
        <button class="primary-btn" id="keybind-save-btn" disabled>Save</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#keybind-cancel-btn").addEventListener("click", close);

  const captureEl = overlay.querySelector(".keybind-capture");
  const saveBtn = overlay.querySelector("#keybind-save-btn");
  let pendingCombo = null;

  if (entity.keybind) captureEl.textContent = formatKeybind(entity.keybind);

  captureEl.addEventListener("keydown", (e) => {
    e.preventDefault();
    if (MODIFIER_KEY_CODES.has(e.code)) return;

    const parts = [];
    if (e.ctrlKey) parts.push("Control");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Super");
    if (parts.length === 0) {
      captureEl.textContent = "Hold Ctrl, Alt, or Shift too...";
      pendingCombo = null;
      saveBtn.disabled = true;
      return;
    }
    parts.push(e.code);
    pendingCombo = parts.join("+");
    captureEl.textContent = formatKeybind(pendingCombo);
    saveBtn.disabled = false;
  });
  captureEl.focus();

  async function save(keybind) {
    try {
      await invoke("set_entity_keybind", { serverId: server.id, entityId: entity.entity_id, keybind });
      entity.keybind = keybind;
      buttonEl.classList.toggle("assigned", !!keybind);
      buttonEl.title = keybind ? `Hotkey: ${formatKeybind(keybind)}` : "Set a hotkey";
      close();
    } catch (err) {
      showToast("Couldn't Save Hotkey", String(err));
    }
  }

  saveBtn.addEventListener("click", () => {
    if (pendingCombo) save(pendingCombo);
  });
  overlay.querySelector("#keybind-clear-btn").addEventListener("click", () => save(null));
}

function buildDeviceRow(server, entity, footprint) {
  const row = document.createElement("div");
  row.className = "device-row";
  row.dataset.entityId = entity.entity_id;
  row.style.gridColumn = `${footprint.col + 1} / span ${footprint.w}`;
  row.style.gridRow = `${footprint.row + 1} / span ${footprint.h}`;
  row.style.setProperty("--tile-zoom", tileZoomValue(entity.content_scale ?? 0));

  const isSwitch = entity.entity_type === 1;

  row.innerHTML = `
    <div class="device-row-scroll">
      <div class="device-main">
        <div class="device-info">
          <span class="device-icon">${ENTITY_ICON[entity.entity_type] || "❔"}</span>
          <div class="device-text">
            <div class="device-name-row">
              <span class="device-name"></span>
              <input class="device-name-input" type="text" hidden />
              <button class="icon-btn rename-btn" title="Rename">✎</button>
            </div>
            <div class="device-type"></div>
          </div>
        </div>
      </div>
      <div class="device-details"></div>
    </div>
  `;

  row.querySelector(".device-name").textContent = entity.name || "Unnamed Device";
  row.querySelector(".device-type").textContent = ENTITY_LABEL[entity.entity_type] || "Device";

  const iconEl = row.querySelector(".device-icon");
  iconEl.title = "Click to change icon";
  updateDeviceIcon(iconEl, entity);
  iconEl.addEventListener("click", () => openIconPicker(server, entity, iconEl));

  const main = row.querySelector(".device-main");
  if (isSwitch) {
    const toggle = document.createElement("button");
    toggle.className = "toggle" + (entity.last_value ? " on" : "");
    toggle.title = entity.last_value ? "On" : "Off";
    toggle.addEventListener("click", () => toggleDevice(server.id, entity.entity_id, toggle));
    main.appendChild(toggle);

    const keybindBtn = document.createElement("button");
    keybindBtn.className = "keybind-btn" + (entity.keybind ? " assigned" : "");
    keybindBtn.textContent = "⌨";
    keybindBtn.title = entity.keybind ? `Hotkey: ${formatKeybind(entity.keybind)}` : "Set a hotkey";
    keybindBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openKeybindModal(server, entity, keybindBtn);
    });
    main.appendChild(keybindBtn);
  } else {
    const refreshBtn = document.createElement("button");
    refreshBtn.className = "refresh-btn";
    refreshBtn.textContent = "⟳";
    refreshBtn.title = "Refresh status";
    refreshBtn.addEventListener("click", () => refreshDevice(server.id, entity.entity_id));
    main.appendChild(refreshBtn);
  }

  const zoomControls = document.createElement("div");
  zoomControls.className = "tile-size-controls";
  const zoomDownBtn = document.createElement("button");
  zoomDownBtn.className = "tile-size-btn";
  zoomDownBtn.textContent = "−";
  zoomDownBtn.title = "Shrink icon/text";
  zoomDownBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    adjustContentScale(server, entity, -1);
  });
  const zoomUpBtn = document.createElement("button");
  zoomUpBtn.className = "tile-size-btn";
  zoomUpBtn.textContent = "+";
  zoomUpBtn.title = "Enlarge icon/text";
  zoomUpBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    adjustContentScale(server, entity, 1);
  });
  zoomControls.appendChild(zoomDownBtn);
  zoomControls.appendChild(zoomUpBtn);
  main.appendChild(zoomControls);

  const dragHandle = document.createElement("span");
  dragHandle.className = "tile-drag-handle";
  dragHandle.textContent = "⠿";
  dragHandle.title = "Drag to move";
  main.appendChild(dragHandle);
  wireTileDrag(row, dragHandle, server, entity);

  const resizeHandle = document.createElement("span");
  resizeHandle.className = "tile-resize-handle";
  resizeHandle.title = "Drag to resize";
  resizeHandle.innerHTML = `<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2 L2 12 M12 6 L6 12 M12 10 L10 12"/></svg>`;
  row.appendChild(resizeHandle);
  wireTileResize(row, resizeHandle, server, entity);

  wireRename(row, server.id, entity);
  renderDeviceDetails(row, entity);

  if (!isSwitch) refreshDevice(server.id, entity.entity_id);

  return row;
}

function getGridMetrics() {
  const list = el("devices-list");
  const rect = list.getBoundingClientRect();
  const styles = getComputedStyle(list);
  const gap = parseFloat(styles.columnGap || styles.gap) || 10;
  const rowHeight = parseFloat(styles.gridAutoRows) || 90;
  const cellW = (rect.width - gap * (DEVICE_GRID_COLS - 1)) / DEVICE_GRID_COLS;
  return { rect, gap, cellW, rowHeight };
}

function pointToCell(clientX, clientY, metrics) {
  const x = clientX - metrics.rect.left;
  const y = clientY - metrics.rect.top;
  const col = clamp(Math.floor(x / (metrics.cellW + metrics.gap)), 0, DEVICE_GRID_COLS - 1);
  const row = Math.max(0, Math.floor(y / (metrics.rowHeight + metrics.gap)));
  return { col, row };
}

function wireTileDrag(row, handle, server, entity) {
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const list = el("devices-list");
    const metrics = getGridMetrics();
    const start = tileFootprint(entity);
    row.classList.add("dragging");
    handle.setPointerCapture(e.pointerId);

    const ghost = document.createElement("div");
    ghost.className = "grid-drop-ghost";
    ghost.style.gridColumn = row.style.gridColumn;
    ghost.style.gridRow = row.style.gridRow;
    list.appendChild(ghost);

    let targetCol = start.col;
    let targetRow = start.row;

    const onMove = (moveEvent) => {
      const cell = pointToCell(moveEvent.clientX, moveEvent.clientY, metrics);
      targetCol = clamp(cell.col, 0, DEVICE_GRID_COLS - start.w);
      targetRow = cell.row;
      ghost.style.gridColumn = `${targetCol + 1} / span ${start.w}`;
      ghost.style.gridRow = `${targetRow + 1} / span ${start.h}`;
    };

    const onUp = async () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      row.classList.remove("dragging");
      ghost.remove();

      if (targetCol === start.col && targetRow === start.row) return;

      const dropRect = { col: targetCol, row: targetRow, w: start.w, h: start.h };
      const others = server.entities
        .filter((en) => en.entity_id !== entity.entity_id)
        .map((en) => ({ entity: en, ...tileFootprint(en) }));
      const overlapping = others.filter((o) => rectsOverlap(dropRect, o));

      const updates = [];
      if (overlapping.length === 0) {
        updates.push({ entity_id: entity.entity_id, grid_col: targetCol, grid_row: targetRow, grid_w: start.w, grid_h: start.h });
      } else if (overlapping.length === 1 && overlapping[0].w === start.w && overlapping[0].h === start.h) {

        const other = overlapping[0];
        updates.push({ entity_id: entity.entity_id, grid_col: targetCol, grid_row: targetRow, grid_w: start.w, grid_h: start.h });
        updates.push({ entity_id: other.entity.entity_id, grid_col: start.col, grid_row: start.row, grid_w: other.w, grid_h: other.h });
      } else {

        return;
      }

      for (const update of updates) {
        const target = server.entities.find((en) => en.entity_id === update.entity_id);
        if (target) {
          target.grid_col = update.grid_col;
          target.grid_row = update.grid_row;
          target.grid_w = update.grid_w;
          target.grid_h = update.grid_h;
        }
      }
      renderDevices(server);
      await persistDeviceLayout(server.id, updates);
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  });
}

const TILE_ZOOM_MIN = -3;
const TILE_ZOOM_MAX = 3;
const TILE_ZOOM_STEP = 0.12;

function tileZoomValue(level) {
  return 1 + clamp(level, TILE_ZOOM_MIN, TILE_ZOOM_MAX) * TILE_ZOOM_STEP;
}

async function adjustContentScale(server, entity, delta) {
  const current = entity.content_scale ?? 0;
  const next = clamp(current + delta, TILE_ZOOM_MIN, TILE_ZOOM_MAX);
  if (next === current) return;

  entity.content_scale = next;
  const row = document.querySelector(`.device-row[data-entity-id="${entity.entity_id}"]`);
  if (row) row.style.setProperty("--tile-zoom", tileZoomValue(next));

  try {
    await invoke("set_entity_content_scale", { serverId: server.id, entityId: entity.entity_id, scale: next });
  } catch (err) {
    showToast("Couldn't Save Zoom", String(err));
  }
}

function wireTileResize(row, handle, server, entity) {
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const metrics = getGridMetrics();
    const start = tileFootprint(entity);
    const startX = e.clientX;
    const startY = e.clientY;
    handle.setPointerCapture(e.pointerId);

    const others = server.entities
      .filter((en) => en.entity_id !== entity.entity_id)
      .map((en) => tileFootprint(en));

    let finalW = start.w;
    let finalH = start.h;

    const onMove = (moveEvent) => {
      const deltaCols = Math.round((moveEvent.clientX - startX) / (metrics.cellW + metrics.gap));
      const deltaRows = Math.round((moveEvent.clientY - startY) / (metrics.rowHeight + metrics.gap));

      let w = clamp(start.w + deltaCols, DEVICE_GRID_MIN_SPAN, Math.min(DEVICE_GRID_MAX_SPAN, DEVICE_GRID_COLS - start.col));
      let h = clamp(start.h + deltaRows, DEVICE_GRID_MIN_SPAN, DEVICE_GRID_MAX_SPAN);

      while (w > DEVICE_GRID_MIN_SPAN && others.some((o) => rectsOverlap({ col: start.col, row: start.row, w, h }, o))) w--;
      while (h > DEVICE_GRID_MIN_SPAN && others.some((o) => rectsOverlap({ col: start.col, row: start.row, w, h }, o))) h--;

      finalW = w;
      finalH = h;
      row.style.gridColumn = `${start.col + 1} / span ${w}`;
      row.style.gridRow = `${start.row + 1} / span ${h}`;
    };

    const onUp = async () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);

      if (finalW === start.w && finalH === start.h) return;
      entity.grid_w = finalW;
      entity.grid_h = finalH;
      entity.grid_col = start.col;
      entity.grid_row = start.row;
      await persistDeviceLayout(server.id, [
        { entity_id: entity.entity_id, grid_col: start.col, grid_row: start.row, grid_w: finalW, grid_h: finalH },
      ]);
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  });
}

function updateDeviceIcon(iconEl, entity) {
  iconEl.textContent = ENTITY_ICON[entity.entity_type] || "❔";
  if (!entity.icon) return;
  getItemIcon(entity.icon).then((src) => {
    if (!src) return;
    iconEl.innerHTML = "";
    const img = document.createElement("img");
    img.className = "device-custom-icon";
    img.src = src;
    img.alt = "";
    iconEl.appendChild(img);
  });
}

function openIconPicker(server, entity, iconEl) {
  const overlay = document.createElement("div");
  overlay.className = "icon-picker-overlay";
  overlay.innerHTML = `
    <div class="icon-picker">
      <div class="icon-picker-header">
        <input type="text" class="icon-picker-search" placeholder="Search items…" />
        <button class="icon-btn icon-picker-close" title="Close">✕</button>
      </div>
      <div class="icon-picker-grid"></div>
      <div class="icon-picker-footer">
        <button class="settings-btn icon-picker-reset">Use default icon</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const searchInput = overlay.querySelector(".icon-picker-search");
  const grid = overlay.querySelector(".icon-picker-grid");

  const close = () => overlay.remove();
  overlay.querySelector(".icon-picker-close").addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  overlay.querySelector(".icon-picker-reset").addEventListener("click", async () => {
    try {
      await invoke("set_entity_icon", { serverId: server.id, entityId: entity.entity_id, shortname: null });
      entity.icon = null;
      updateDeviceIcon(iconEl, entity);
    } catch (err) {
      showToast("Couldn't Update Icon", String(err));
    }
    close();
  });

  const selectIcon = async (shortname) => {
    try {
      await invoke("set_entity_icon", { serverId: server.id, entityId: entity.entity_id, shortname });
      entity.icon = shortname;
      updateDeviceIcon(iconEl, entity);
    } catch (err) {
      showToast("Couldn't Update Icon", String(err));
    }
    close();
  };

  function runSearch(query) {
    grid.innerHTML = "";
    const q = query.trim().toLowerCase();

    if (!state.gameFolder) {
      grid.innerHTML = `<div class="empty-panel-hint">Set up item icons (bottom of the sidebar) to browse icons here.</div>`;
      return;
    }
    if (!q) {
      grid.innerHTML = `<div class="empty-panel-hint">Type to search item icons…</div>`;
      return;
    }

    const matches = [...state.items.values()]
      .filter((info) => info.n.toLowerCase().includes(q) || info.s.toLowerCase().includes(q))
      .slice(0, 60);

    if (matches.length === 0) {
      grid.innerHTML = `<div class="empty-panel-hint">No matching items.</div>`;
      return;
    }

    for (const info of matches) {
      const btn = document.createElement("button");
      btn.className = "icon-picker-option";
      btn.title = info.n;

      const iconWrap = document.createElement("span");
      iconWrap.className = "item-icon-wrap";
      iconWrap.textContent = info.n.slice(0, 2).toUpperCase();
      btn.appendChild(iconWrap);

      btn.addEventListener("click", () => selectIcon(info.s));
      grid.appendChild(btn);

      getItemIcon(info.s).then((src) => {
        if (!src) return;
        iconWrap.textContent = "";
        const img = document.createElement("img");
        img.className = "item-icon";
        img.src = src;
        img.alt = info.n;
        iconWrap.appendChild(img);
      });
    }
  }

  searchInput.addEventListener("input", () => runSearch(searchInput.value));
  runSearch("");
  searchInput.focus();
}

function wireRename(row, serverId, entity) {
  const nameSpan = row.querySelector(".device-name");
  const input = row.querySelector(".device-name-input");
  const renameBtn = row.querySelector(".rename-btn");

  const startEdit = () => {
    input.value = entity.name || "";
    nameSpan.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  };

  const commit = async () => {
    const newName = input.value.trim();
    input.hidden = true;
    nameSpan.hidden = false;
    if (!newName || newName === entity.name) return;
    const previous = entity.name;
    entity.name = newName;
    nameSpan.textContent = newName;
    try {
      await invoke("rename_entity", { serverId, entityId: entity.entity_id, name: newName });
      renderSidebar();
    } catch (err) {
      entity.name = previous;
      nameSpan.textContent = previous;
      showToast("Rename Failed", String(err));
    }
  };

  renameBtn.addEventListener("click", startEdit);
  nameSpan.addEventListener("click", startEdit);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
    if (e.key === "Escape") {
      input.value = entity.name || "";
      input.blur();
    }
  });
  input.addEventListener("blur", commit);
}

function renderDeviceDetails(row, entity) {
  const details = row.querySelector(".device-details");

  if (entity.entity_type === 2) {

    if (entity.last_alarm_message) {
      details.innerHTML = `<div class="alarm-last">🚨 ${escapeHtml(entity.last_alarm_message)} <span class="when">${relativeTime(entity.last_alarm_at)}</span></div>`;
    } else {
      details.innerHTML = `<div class="empty-panel-hint">No alarm triggers yet.</div>`;
    }
    return;
  }

  if (entity.entity_type === 3) {
    renderStorageDetails(details, row, entity);
    return;
  }

  details.innerHTML = "";
}

const MATERIAL_SHORTNAMES = new Set([
  "wood",
  "stones",
  "metal.ore",
  "metal.fragments",
  "metal.refined",
  "hq.metal.ore",
  "sulfur",
  "sulfur.ore",
  "cloth",
  "leather",
  "scrap",
  "gunpowder",
  "lowgradefuel",
  "charcoal",
  "crude.oil",
  "fat.animal",
  "fat.vegetable",
  "fat.tallow",
  "bone.fragments",
]);

function isMaterialItem(itemId) {
  const shortname = itemShortname(itemId);
  return shortname ? MATERIAL_SHORTNAMES.has(shortname) : false;
}

function isToolCupboard(entity) {
  const p = entity.payload;
  if (!p) return false;
  return p.has_protection === true || p.capacity === 24;
}

function upkeepText(hasProtection, protectionExpiry) {
  if (!hasProtection || !protectionExpiry) return "No upkeep";
  const remainingSec = protectionExpiry - Math.floor(Date.now() / 1000);
  if (remainingSec <= 0) return "Upkeep expired";
  const days = Math.floor(remainingSec / 86400);
  const hours = Math.floor((remainingSec % 86400) / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  if (days > 0) return `Upkeep ${days}d ${hours}h`;
  if (hours > 0) return `Upkeep ${hours}h ${mins}m`;
  return `Upkeep ${mins}m`;
}

function formatQty(n) {
  if (n >= 1000) return `${Math.round(n / 100) / 10}k`;
  return String(n);
}

function buildMiniChip(item) {
  const chip = document.createElement("span");
  chip.className = "mini-chip";
  const name = itemName(item.item_id);
  chip.title = `${name} x${item.quantity}`;

  const iconWrap = document.createElement("span");
  iconWrap.className = "mini-icon";
  chip.appendChild(iconWrap);

  const qty = document.createElement("span");
  qty.className = "mini-qty";
  qty.textContent = formatQty(item.quantity);
  chip.appendChild(qty);

  getItemIcon(itemShortname(item.item_id)).then((src) => {
    if (!src) return;
    const img = document.createElement("img");
    img.src = src;
    img.alt = name;
    iconWrap.appendChild(img);
  });

  return chip;
}

function renderMiniSummary(container, entity) {
  container.innerHTML = "";
  const { items, capacity, has_protection, protection_expiry } = entity.payload;
  const isTC = isToolCupboard(entity);

  if (!items || items.length === 0) {
    const empty = document.createElement("span");
    empty.className = "mini-empty";
    empty.textContent = "Empty";
    container.appendChild(empty);
  } else {
    const highlight = isTC ? items.filter((i) => isMaterialItem(i.item_id)) : items;
    const toShow = highlight.slice(0, 6);
    for (const item of toShow) container.appendChild(buildMiniChip(item));
    if (highlight.length > toShow.length) {
      const more = document.createElement("span");
      more.className = "mini-more";
      more.textContent = `+${highlight.length - toShow.length}`;
      container.appendChild(more);
    }
  }

  const meta = document.createElement("span");
  meta.className = "mini-meta";
  let metaText = `${items ? items.length : 0}${capacity ? `/${capacity}` : ""}`;
  if (isTC) metaText += ` · ${upkeepText(has_protection, protection_expiry)}`;
  meta.textContent = metaText;
  container.appendChild(meta);
}

function checkThresholdAlerts(entity, payload) {
  const alerts = entity.threshold_alerts || [];
  if (alerts.length === 0) return;

  for (const alert of alerts) {
    const qty = (payload.items || [])
      .filter((i) => i.item_id === alert.item_id)
      .reduce((sum, i) => sum + i.quantity, 0);
    const crossed = alert.direction === "below" ? qty < alert.threshold : qty > alert.threshold;
    const key = `${entity.entity_id}:${alert.id}`;
    const wasCrossed = state.thresholdAlertRuntime.get(key) || false;
    state.thresholdAlertRuntime.set(key, crossed);

    if (crossed && !wasCrossed) {
      const title = "Storage Threshold Alert";
      const body = `${entity.name}: ${itemName(alert.item_id)} is ${alert.direction} ${alert.threshold} (currently ${qty})`;
      showToast(title, body);
      if (state.notificationSettings.storage_threshold !== false) {
        invoke("notify_local", { title, body }).catch(() => {});
      }
    }
  }
}

function openThresholdAlertsModal(server, entity) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-box threshold-modal">
      <h2></h2>
      <div class="threshold-alert-list"></div>
      <form id="add-threshold-form">
        <select id="threshold-item-select"></select>
        <select id="threshold-direction-select">
          <option value="below">Below</option>
          <option value="above">Above</option>
        </select>
        <input type="number" id="threshold-value-input" min="0" step="1" placeholder="Qty" required />
        <button type="submit" class="settings-btn">Add</button>
      </form>
      <div class="modal-actions">
        <button class="settings-btn" id="threshold-close-btn">Close</button>
      </div>
    </div>
  `;
  overlay.querySelector("h2").textContent = `Storage Alerts - ${entity.name}`;

  const itemSelect = overlay.querySelector("#threshold-item-select");
  const sortedItems = [...state.items.entries()].sort((a, b) => a[1].n.localeCompare(b[1].n));
  for (const [itemId, info] of sortedItems) {
    const opt = document.createElement("option");
    opt.value = itemId;
    opt.textContent = info.n;
    itemSelect.appendChild(opt);
  }

  function renderList() {
    const listEl = overlay.querySelector(".threshold-alert-list");
    listEl.innerHTML = "";
    const alerts = entity.threshold_alerts || [];
    if (alerts.length === 0) {
      listEl.innerHTML = `<p class="empty-panel-hint">No alerts configured for this device yet.</p>`;
      return;
    }
    for (const alert of alerts) {
      const row = document.createElement("div");
      row.className = "threshold-alert-row";
      row.innerHTML = `<span class="threshold-alert-text"></span><button class="icon-btn remove-btn" title="Remove">✕</button>`;
      row.querySelector(".threshold-alert-text").textContent =
        `Notify when ${itemName(alert.item_id)} goes ${alert.direction} ${alert.threshold}`;
      row.querySelector(".remove-btn").addEventListener("click", async () => {
        try {
          await invoke("remove_threshold_alert", {
            serverId: server.id,
            entityId: entity.entity_id,
            alertId: alert.id,
          });
          entity.threshold_alerts = (entity.threshold_alerts || []).filter((a) => a.id !== alert.id);
          renderList();
          const row = document.querySelector(`.device-row[data-entity-id="${entity.entity_id}"]`);
          if (row) renderDeviceDetails(row, entity);
        } catch (err) {
          showToast("Couldn't Remove Alert", String(err));
        }
      });
      listEl.appendChild(row);
    }
  }
  renderList();

  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#threshold-close-btn").addEventListener("click", close);

  overlay.querySelector("#add-threshold-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const itemId = parseInt(itemSelect.value, 10);
    const direction = overlay.querySelector("#threshold-direction-select").value;
    const threshold = parseInt(overlay.querySelector("#threshold-value-input").value, 10);
    if (!Number.isFinite(itemId) || !Number.isFinite(threshold) || threshold < 0) return;
    try {
      const alert = await invoke("add_threshold_alert", {
        serverId: server.id,
        entityId: entity.entity_id,
        itemId,
        threshold,
        direction,
      });
      entity.threshold_alerts = [...(entity.threshold_alerts || []), alert];
      renderList();
      overlay.querySelector("#threshold-value-input").value = "";
      const row = document.querySelector(`.device-row[data-entity-id="${entity.entity_id}"]`);
      if (row) renderDeviceDetails(row, entity);
    } catch (err) {
      showToast("Couldn't Add Alert", String(err));
    }
  });
}

function renderStorageDetails(details, row, entity) {
  if (!entity.payload) {
    details.innerHTML = `<div class="empty-panel-hint">Loading contents…</div>`;
    return;
  }

  const { items, capacity } = entity.payload;
  const expanded = entity.detailsExpanded === true;

  details.innerHTML = "";

  const header = document.createElement("div");
  header.className = "storage-collapse-header";
  const chevron = document.createElement("span");
  chevron.className = "collapse-chevron";
  chevron.textContent = expanded ? "▾" : "▸";
  header.appendChild(chevron);

  const miniSummary = document.createElement("div");
  miniSummary.className = "storage-mini-summary";
  renderMiniSummary(miniSummary, entity);
  header.appendChild(miniSummary);

  header.addEventListener("click", () => {
    entity.detailsExpanded = !expanded;
    renderStorageDetails(details, row, entity);
  });
  details.appendChild(header);

  if (!expanded) return;

  const expandedWrap = document.createElement("div");
  expandedWrap.className = "storage-expanded";

  const viewMode = entity.viewMode || "grid";
  const toolbar = document.createElement("div");
  toolbar.className = "storage-toolbar";
  const summary = document.createElement("span");
  summary.className = "storage-summary";
  let summaryText = `${items.length} stack${items.length === 1 ? "" : "s"}${capacity ? ` / ${capacity} slots` : ""}`;
  if (isToolCupboard(entity)) {
    summaryText += ` · ${upkeepText(entity.payload.has_protection, entity.payload.protection_expiry)}`;
  }
  summary.textContent = summaryText;
  toolbar.appendChild(summary);

  const toolbarBtns = document.createElement("div");
  toolbarBtns.className = "storage-toolbar-btns";

  const alertsBtn = document.createElement("button");
  alertsBtn.className = "view-toggle-btn";
  const alertCount = (entity.threshold_alerts || []).length;
  alertsBtn.textContent = alertCount > 0 ? `🔔 Alerts (${alertCount})` : "🔔 Alerts";
  alertsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const server = state.servers.get(state.activeServerId);
    if (server) openThresholdAlertsModal(server, entity);
  });
  toolbarBtns.appendChild(alertsBtn);

  if (items && items.length > 0) {
    const toggleBtn = document.createElement("button");
    toggleBtn.className = "view-toggle-btn";
    toggleBtn.textContent = viewMode === "grid" ? "List view" : "Grid view";
    toggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      entity.viewMode = viewMode === "grid" ? "list" : "grid";
      renderStorageDetails(details, row, entity);
    });
    toolbarBtns.appendChild(toggleBtn);
  }
  toolbar.appendChild(toolbarBtns);
  expandedWrap.appendChild(toolbar);

  if (!items || items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-panel-hint";
    empty.textContent = "Empty";
    expandedWrap.appendChild(empty);
  } else if (viewMode === "list") {
    expandedWrap.appendChild(buildStorageList(items));
  } else if (isToolCupboard(entity)) {
    const materials = items.filter((i) => isMaterialItem(i.item_id));
    const tools = items.filter((i) => !isMaterialItem(i.item_id));
    const wrap = document.createElement("div");
    wrap.appendChild(buildStorageGridSection("Tools & Items", tools));
    wrap.appendChild(buildStorageGridSection("Materials", materials));
    expandedWrap.appendChild(wrap);
  } else {
    expandedWrap.appendChild(buildStorageGrid(items, capacity));
  }

  expandedWrap.addEventListener("click", (e) => e.stopPropagation());
  details.appendChild(expandedWrap);
}

function buildStorageList(items) {
  const wrap = document.createElement("div");
  wrap.className = "storage-items";
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "storage-item";
    const label = document.createElement("span");
    label.textContent = itemName(item.item_id) + (item.item_is_blueprint ? " (BP)" : "");
    const qty = document.createElement("span");
    qty.textContent = `x${item.quantity}`;
    row.appendChild(label);
    row.appendChild(qty);
    wrap.appendChild(row);
  }
  return wrap;
}

function buildItemSlot(item) {
  const name = itemName(item.item_id);
  const slot = document.createElement("div");
  slot.className = "item-slot";
  slot.title = `${name} x${item.quantity}${item.item_is_blueprint ? " (Blueprint)" : ""}`;

  const iconWrap = document.createElement("div");
  iconWrap.className = "item-icon-wrap";
  iconWrap.textContent = name.slice(0, 2).toUpperCase();
  slot.appendChild(iconWrap);

  const qty = document.createElement("span");
  qty.className = "item-qty";
  qty.textContent = item.quantity;
  slot.appendChild(qty);

  if (item.item_is_blueprint) {
    const bp = document.createElement("span");
    bp.className = "item-bp-badge";
    bp.textContent = "BP";
    slot.appendChild(bp);
  }

  getItemIcon(itemShortname(item.item_id)).then((src) => {
    if (!src) return;
    iconWrap.textContent = "";
    const img = document.createElement("img");
    img.className = "item-icon";
    img.src = src;
    img.alt = name;
    iconWrap.appendChild(img);
  });

  return slot;
}

function buildEmptySlot() {
  const slot = document.createElement("div");
  slot.className = "item-slot empty";
  return slot;
}

function buildStorageGrid(items, capacity) {
  const grid = document.createElement("div");
  grid.className = "storage-grid";

  const slotCount = Math.min(Math.max(capacity || 0, items.length), 200);

  for (let i = 0; i < slotCount; i++) {
    grid.appendChild(items[i] ? buildItemSlot(items[i]) : buildEmptySlot());
  }
  return grid;
}

function buildStorageGridSection(label, items) {
  const section = document.createElement("div");
  section.className = "storage-grid-section";

  const heading = document.createElement("div");
  heading.className = "storage-grid-label";
  heading.textContent = label;
  section.appendChild(heading);

  const grid = document.createElement("div");
  grid.className = "storage-grid";
  if (items.length === 0) {
    grid.appendChild(buildEmptySlot());
  } else {
    for (const item of items) grid.appendChild(buildItemSlot(item));
  }
  section.appendChild(grid);

  return section;
}

async function toggleDevice(serverId, entityId, toggleEl) {
  const nextValue = !toggleEl.classList.contains("on");
  toggleEl.classList.toggle("on", nextValue);
  toggleEl.title = nextValue ? "On" : "Off";
  try {
    await invoke("toggle_entity", { serverId, entityId, value: nextValue });
  } catch (err) {
    toggleEl.classList.toggle("on", !nextValue);
    toggleEl.title = !nextValue ? "On" : "Off";
    showToast("Toggle Failed", String(err));
  }
}

async function refreshDevice(serverId, entityId) {
  try {
    const payload = await invoke("refresh_entity", { serverId, entityId });
    const server = state.servers.get(serverId);
    const entity = server?.entities.find((e) => e.entity_id === entityId);
    if (entity) entity.payload = payload;

    const row = document.querySelector(`.device-row[data-entity-id="${entityId}"]`);
    if (row && entity) {
      renderDeviceDetails(row, entity);
      const toggle = row.querySelector(".toggle");
      if (toggle) {
        toggle.classList.toggle("on", !!payload.value);
        toggle.title = payload.value ? "On" : "Off";
      }
    }
  } catch (err) {
    showToast("Refresh Failed", String(err));
  }
}

async function loadTeamChat(id) {
  try {
    const messages = await invoke("get_team_chat", { serverId: id });
    if (state.activeServerId !== id) return;
    const container = el("chat-messages");
    container.innerHTML = "";
    if (messages.length === 0) {
      container.innerHTML = `<p class="empty-panel-hint">No team chat messages yet.</p>`;
    }
    for (const msg of messages) appendChatMessage(msg);
    container.scrollTop = container.scrollHeight;
  } catch (err) {
    if (state.activeServerId !== id) return;
    el("chat-messages").innerHTML = `<p class="empty-panel-hint">${escapeHtml(String(err))}</p>`;
  }
}

function appendChatMessage(msg) {
  const container = el("chat-messages");
  const empty = container.querySelector(".empty-panel-hint");
  if (empty) empty.remove();

  const div = document.createElement("div");
  div.className = "chat-msg";
  const when = msg.time ? new Date(msg.time * 1000).toLocaleTimeString() : "";
  div.innerHTML = `<span class="who"></span><span class="when"></span><div class="text"></div>`;
  div.querySelector(".who").textContent = maskPlayerName(msg.steam_id, msg.name || "Unknown");
  div.querySelector(".when").textContent = when;
  div.querySelector(".text").textContent = msg.message || "";
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function setClanChatFormEnabled(enabled) {
  el("clan-chat-input").disabled = !enabled;
  el("clan-chat-form").querySelector("button").disabled = !enabled;
}

async function loadClanChat(id) {
  try {
    const messages = await invoke("get_clan_chat", { serverId: id });
    if (state.activeServerId !== id) return;
    const container = el("clan-chat-messages");
    container.innerHTML = "";
    if (messages.length === 0) {
      container.innerHTML = `<p class="empty-panel-hint">No clan chat messages yet.</p>`;
    }
    for (const msg of messages) appendClanChatMessage(msg);
    container.scrollTop = container.scrollHeight;
    setClanChatFormEnabled(true);
  } catch (err) {
    if (state.activeServerId !== id) return;
    if (String(err).includes("no_clan")) {
      el("clan-chat-panel").hidden = true;
    } else {
      el("clan-chat-messages").innerHTML = `<p class="empty-panel-hint">${escapeHtml(String(err))}</p>`;
    }
    setClanChatFormEnabled(false);
  }
}

function appendClanChatMessage(msg) {
  const container = el("clan-chat-messages");
  const empty = container.querySelector(".empty-panel-hint");
  if (empty) empty.remove();

  const div = document.createElement("div");
  div.className = "chat-msg";
  const when = msg.time ? new Date(msg.time * 1000).toLocaleTimeString() : "";
  div.innerHTML = `<span class="who"></span><span class="when"></span><div class="text"></div>`;
  div.querySelector(".who").textContent = maskPlayerName(msg.steam_id, msg.name || "Unknown");
  div.querySelector(".when").textContent = when;
  div.querySelector(".text").textContent = msg.message || "";
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function escapeHtml(str) {
  const d = document.createElement("div");
  d.textContent = str;
  return d.innerHTML;
}

async function updateSteamStatus() {
  const linked = await invoke("is_steam_linked");
  el("steam-status").textContent = linked
    ? "Steam account linked. Pair servers/devices in-game."
    : "Not linked yet.";
  el("link-steam-btn").textContent = linked ? "Re-link Steam Account" : "Link Steam Account";
}

function wireEvents() {
  el("link-steam-btn").addEventListener("click", async () => {
    el("link-steam-btn").disabled = true;
    try {
      await invoke("link_steam_account");
    } catch (err) {
      showToast("Link Failed", String(err));
    } finally {
      el("link-steam-btn").disabled = false;
    }
  });

  el("remove-server-btn").addEventListener("click", async () => {
    if (!state.activeServerId) return;
    const id = state.activeServerId;
    await invoke("remove_server", { serverId: id });
    state.activeServerId = null;
    showNoServerView();
    refreshServers();
  });

  const openIconEditor = () => {
    const server = state.servers.get(state.activeServerId);
    if (server) openCustomIconModal(server);
  };
  el("server-icon-wrap").addEventListener("click", openIconEditor);
  el("server-icon-wrap").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openIconEditor();
    }
  });

  el("detect-game-folder-btn").addEventListener("click", async () => {
    const btn = el("detect-game-folder-btn");
    btn.disabled = true;
    try {
      const found = state.detectedGameFolder || (await invoke("detect_game_folder"));
      if (!found) {
        showToast("Not Found", "Couldn't find a Rust install automatically. Try Browse instead.");
        return;
      }
      await invoke("set_game_folder", { path: found });
      await applyGameFolder(found);
    } catch (err) {
      showToast("Setup Failed", String(err));
    } finally {
      btn.disabled = false;
    }
  });

  el("browse-game-folder-btn").addEventListener("click", async () => {
    const btn = el("browse-game-folder-btn");
    btn.disabled = true;
    try {
      const picked = await invoke("pick_game_folder");
      if (picked) await applyGameFolder(picked);
    } catch (err) {
      showToast("Setup Failed", String(err));
    } finally {
      btn.disabled = false;
    }
  });

  el("chat-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = el("chat-input");
    const message = input.value.trim();
    if (!message || !state.activeServerId) return;
    input.value = "";
    try {
      await invoke("send_team_message", { serverId: state.activeServerId, message });
    } catch (err) {
      showToast("Send Failed", String(err));
    }
  });

  el("clan-chat-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = el("clan-chat-input");
    const message = input.value.trim();
    if (!message || !state.activeServerId) return;
    input.value = "";
    try {
      await invoke("send_clan_message", { serverId: state.activeServerId, message });
    } catch (err) {
      showToast("Send Failed", String(err));
    }
  });

  listen("server-paired", (event) => {
    const server = event.payload;
    const isNew = !state.servers.has(server.id);
    state.servers.set(server.id, { ...server, entities: state.servers.get(server.id)?.entities || server.entities });
    renderSidebar();
    if (isNew && !state.activeServerId) {
      selectServer(server.id);
    }
  });

  listen("entity-paired", (event) => {
    const { server_id, entity } = event.payload;
    const server = state.servers.get(server_id);
    if (!server) return;
    const idx = server.entities.findIndex((e) => e.entity_id === entity.entity_id);
    if (idx >= 0) server.entities[idx] = entity;
    else server.entities.push(entity);
    renderSidebar();
    if (state.activeServerId === server_id) renderDevices(server);
  });

  listen("notification", (event) => {
    showToast(event.payload.title, event.payload.body);
  });

  listen("steam-linked", () => {
    updateSteamStatus();
    showToast("Steam Linked", "Your Steam account is now linked to RustNotify.");
  });

  listen("request-exit-confirm", () => {
    if (document.querySelector(".modal-overlay")) return;
    openExitConfirm();
  });

  listen("rustplus-broadcast", (event) => {
    const { server_id, broadcast } = event.payload;
    if (server_id !== state.activeServerId) return;

    if (broadcast.team_message?.message) {
      appendChatMessage(broadcast.team_message.message);
    }

    if (broadcast.entity_changed) {
      const { entity_id, payload } = broadcast.entity_changed;
      const server = state.servers.get(server_id);
      const entity = server?.entities.find((e) => e.entity_id === entity_id);
      if (entity) {
        entity.last_value = payload?.value ?? entity.last_value;
        entity.payload = payload || entity.payload;
        if (payload) checkThresholdAlerts(entity, payload);
      }
      const row = document.querySelector(`.device-row[data-entity-id="${entity_id}"]`);
      if (row && entity) {
        const toggle = row.querySelector(".toggle");
        if (toggle) {
          toggle.classList.toggle("on", !!payload?.value);
          toggle.title = payload?.value ? "On" : "Off";
        }
        renderDeviceDetails(row, entity);
      }
    }

    if (broadcast.team_changed?.team_info) {
      const server = state.servers.get(server_id);
      if (server) server.teamInfo = broadcast.team_changed.team_info;
      if (state.activeServerTab === "team") {
        renderTeamPanel(broadcast.team_changed.team_info);
      } else if (state.activeServerTab === "map") {
        renderMapMarkers(server);
      }
    }

    if (broadcast.clan_message?.message) {
      appendClanChatMessage(broadcast.clan_message.message);
    }

    if (broadcast.clan_changed?.clan_info) {
      const server = state.servers.get(server_id);
      if (server) server.clanInfo = broadcast.clan_changed.clan_info;
      if (state.activeServerTab === "clan") {
        renderClanPanel(broadcast.clan_changed.clan_info);
      }
    }
  });

  listen("entity-alarm", (event) => {
    const { server_id, entity_id, message, at } = event.payload;
    const server = state.servers.get(server_id);
    const entity = server?.entities.find((e) => e.entity_id === entity_id);
    if (entity) {
      entity.last_alarm_message = message;
      entity.last_alarm_at = at;
    }
    if (server_id === state.activeServerId) {
      const row = document.querySelector(`.device-row[data-entity-id="${entity_id}"]`);
      if (row && entity) renderDeviceDetails(row, entity);
    }
  });

  listen("entity-toggled", (event) => {
    const { server_id, entity_id, value } = event.payload;
    const server = state.servers.get(server_id);
    const entity = server?.entities.find((e) => e.entity_id === entity_id);
    if (entity) entity.last_value = value;
    if (server_id === state.activeServerId) {
      const row = document.querySelector(`.device-row[data-entity-id="${entity_id}"]`);
      const toggle = row?.querySelector(".toggle");
      if (toggle) {
        toggle.classList.toggle("on", !!value);
        toggle.title = value ? "On" : "Off";
      }
    }
  });

  el("dashboard-tab-btn").addEventListener("click", showDashboardTab);
  el("monuments-tab-btn").addEventListener("click", showMonumentsTab);
  el("settings-tab-btn").addEventListener("click", showSettingsTab);

  el("exit-btn").addEventListener("click", async () => {
    if (state.confirmBeforeExit === false) {
      await invoke("exit_app");
      return;
    }
    openExitConfirm();
  });

  el("confirm-exit-checkbox").addEventListener("change", async (e) => {
    const value = e.target.checked;
    state.confirmBeforeExit = value;
    try {
      await invoke("set_confirm_before_exit", { value });
    } catch (err) {
      showToast("Couldn't Save Setting", String(err));
    }
  });

  el("close-to-tray-checkbox").addEventListener("change", async (e) => {
    const value = e.target.checked;
    state.closeToTray = value;
    try {
      await invoke("set_close_to_tray", { value });
    } catch (err) {
      showToast("Couldn't Save Setting", String(err));
    }
  });

  el("check-update-btn").addEventListener("click", () => checkForUpdates(false));

  el("check-prerelease-checkbox").addEventListener("change", async (e) => {
    const value = e.target.checked;
    state.checkPrereleaseUpdates = value;
    try {
      await invoke("set_check_prerelease_updates", { value });
    } catch (err) {
      showToast("Couldn't Save Setting", String(err));
    }
  });

  el("show-monument-images-checkbox").addEventListener("change", async (e) => {
    const value = e.target.checked;
    state.showMonumentImages = value;
    try {
      await invoke("set_show_monument_images", { value });
    } catch (err) {
      showToast("Couldn't Save Setting", String(err));
    }
  });

  document.querySelectorAll(".server-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.classList.contains("tab-disabled")) return;
      setServerTab(btn.dataset.tab);
    });
  });

  el("map-refresh-btn").addEventListener("click", () => {
    if (state.activeServerId) loadMap(state.activeServerId);
  });

  el("map-show-team-toggle").addEventListener("change", (e) => {
    state.mapSettings.show_team = e.target.checked;
    saveMapSettings();
    const server = state.servers.get(state.activeServerId);
    if (server) renderMapMarkers(server);
  });

  el("map-show-grid-toggle").addEventListener("change", (e) => {
    state.mapSettings.show_grid = e.target.checked;
    saveMapSettings();
    const server = state.servers.get(state.activeServerId);
    if (server) renderMapGrid(server);
  });

  el("map-show-monuments-toggle").addEventListener("change", (e) => {
    state.mapSettings.show_monuments = e.target.checked;
    saveMapSettings();
    const server = state.servers.get(state.activeServerId);
    if (server) renderMapMonuments(server);
  });

  el("map-show-tunnels-toggle").addEventListener("change", (e) => {
    state.mapSettings.show_train_tunnels = e.target.checked;
    saveMapSettings();
    const server = state.servers.get(state.activeServerId);
    if (server) renderMapMonuments(server);
  });

  el("map-zoom-in-btn").addEventListener("click", () => setMapZoom(state.mapZoom * 1.4));
  el("map-zoom-out-btn").addEventListener("click", () => setMapZoom(state.mapZoom / 1.4));
  el("map-zoom-reset-btn").addEventListener("click", resetMapView);

  el("map-add-pin-btn").addEventListener("click", () => setAddingPinMode(!state.addingPin));

  window.addEventListener("resize", () => {
    if (state.activeServerTab !== "map") return;
    const server = state.servers.get(state.activeServerId);
    if (server?.mapInfo) {
      fitMapContainer(server);
      applyMapTransform();
    }
  });

  const mapViewport = el("map-viewport");
  mapViewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      setMapZoom(state.mapZoom * factor, e.clientX, e.clientY);
    },
    { passive: false },
  );

  let pointerDownAt = null;

  mapViewport.addEventListener("pointerdown", (e) => {
    pointerDownAt = { x: e.clientX, y: e.clientY };

    if (e.target.closest(".map-pin-marker, .map-event-marker, .monument-label")) return;
    if (state.mapZoom <= MAP_MIN_ZOOM) return;
    e.preventDefault();
    state.mapDrag = { startX: e.clientX, startY: e.clientY, panX: state.mapPanX, panY: state.mapPanY };
    mapViewport.setPointerCapture(e.pointerId);
    mapViewport.classList.add("dragging");
  });

  mapViewport.addEventListener("pointermove", (e) => {
    if (!state.mapDrag) return;
    state.mapPanX = state.mapDrag.panX + (e.clientX - state.mapDrag.startX);
    state.mapPanY = state.mapDrag.panY + (e.clientY - state.mapDrag.startY);
    applyMapTransform();
  });

  mapViewport.addEventListener("pointerup", (e) => {
    state.mapDrag = null;
    mapViewport.classList.remove("dragging");

    const start = pointerDownAt;
    pointerDownAt = null;
    if (!state.addingPin || !start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 6) return;

    const server = state.servers.get(state.activeServerId);
    if (!server?.mapInfo) return;

    const hit = document.elementFromPoint(e.clientX, e.clientY);
    if (hit && hit.closest(".map-pin-marker, .monument-label, .map-event-marker, .map-player-marker")) return;

    const { x, y } = worldCoordsFromMapClick(e.clientX, e.clientY, server);
    setAddingPinMode(false);
    openAddPinModal(server, x, y);
  });

  mapViewport.addEventListener("pointercancel", () => {
    state.mapDrag = null;
    pointerDownAt = null;
    mapViewport.classList.remove("dragging");
  });

  el("accent-color-input").addEventListener("input", (e) => {
    applyAccentTheme(e.target.value);
  });

  el("accent-color-input").addEventListener("change", async (e) => {
    try {
      await invoke("set_accent_color", { hex: e.target.value });
    } catch (err) {
      showToast("Couldn't Save Color", String(err));
    }
  });

  el("reset-theme-btn").addEventListener("click", async () => {
    resetAccentTheme();
    el("accent-color-input").value = getDefaultAccentHex();
    try {
      await invoke("reset_accent_color");
    } catch (err) {
      showToast("Couldn't Reset Color", String(err));
    }
  });

  document.querySelectorAll("#ui-density-controls .segmented-option").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const density = btn.dataset.density;
      state.uiDensity = density;
      applyUiDensity(density);
      try {
        await invoke("set_ui_density", { density });
      } catch (err) {
        showToast("Couldn't Save UI Density", String(err));
      }
    });
  });

  document.querySelectorAll("#icon-fit-controls .segmented-option").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const fit = btn.dataset.fit;
      state.iconFit = fit;
      applyIconFit(fit);
      try {
        await invoke("set_icon_fit", { fit });
      } catch (err) {
        showToast("Couldn't Save Icon Fit", String(err));
      }
    });
  });

  for (const [id, key] of MAP_COLOR_INPUTS) {
    el(id).addEventListener("input", (e) => {
      state.mapSettings[key] = e.target.value;
      applyMapSettings();
      refreshActiveMapMonuments();
    });
    el(id).addEventListener("change", saveMapSettings);
  }

  el("reset-map-colors-btn").addEventListener("click", async () => {
    for (const [id, key] of MAP_COLOR_INPUTS) {
      state.mapSettings[key] = null;
      el(id).value = DEFAULT_MAP_COLORS[key];
    }
    applyMapSettings();
    refreshActiveMapMonuments();
    try {
      await invoke("set_map_settings", { settings: state.mapSettings });
    } catch (err) {
      showToast("Couldn't Reset Map Colors", String(err));
    }
  });

  el("monument-override-add-btn").addEventListener("click", async () => {
    const name = el("monument-override-select").value;
    const color = el("monument-override-color-input").value;
    if (!name) return;
    state.mapSettings.monument_colors[name] = color;
    renderMonumentOverrideList();
    await saveMapSettings();
    refreshActiveMapMonuments();
  });

  document.querySelectorAll(".settings-section-toggle").forEach((toggle) => {
    const body = toggle.nextElementSibling;
    const toggleSection = () => {
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!expanded));
      body.hidden = expanded;
    };
    toggle.addEventListener("click", toggleSection);
    toggle.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleSection();
      }
    });
  });

  el("streamer-mode-checkbox").addEventListener("change", async (e) => {
    state.streamerMode = e.target.checked;
    state.streamerAliasMap.clear();
    applyStreamerModeToUI();
    try {
      await invoke("set_streamer_mode", { value: state.streamerMode });
    } catch (err) {
      showToast("Couldn't Save Setting", String(err));
    }
  });

  for (const [id, key] of NOTIF_SETTINGS_INPUTS) {
    el(id).addEventListener("change", async (e) => {
      state.notificationSettings[key] = e.target.checked;
      try {
        await invoke("set_notification_settings", { settings: state.notificationSettings });
      } catch (err) {
        showToast("Couldn't Save Setting", String(err));
      }
    });
  }

  el("death-history-limit-save-btn").addEventListener("click", async () => {
    const value = parseInt(el("death-history-limit-input").value, 10);
    if (!Number.isFinite(value) || value < 1) return;
    const clamped = Math.min(200, Math.max(1, value));
    el("death-history-limit-input").value = clamped;
    state.deathHistoryLimit = clamped;
    try {
      await invoke("set_death_history_limit", { limit: clamped });
      showToast("Setting Saved", `Death history will keep the last ${clamped} entries per server.`);
    } catch (err) {
      showToast("Couldn't Save Setting", String(err));
    }
  });

  el("clear-death-log-btn").addEventListener("click", async () => {
    if (!state.activeServerId) return;
    try {
      await invoke("clear_death_log", { serverId: state.activeServerId });
      const server = state.servers.get(state.activeServerId);
      if (server) server.death_log = [];
      renderDeathLog(server);
    } catch (err) {
      showToast("Couldn't Clear Death History", String(err));
    }
  });

  listen("death-log-updated", async (event) => {
    const serverId = event.payload;
    try {
      const servers = await invoke("list_servers");
      const updated = servers.find((s) => s.id === serverId);
      const server = state.servers.get(serverId);
      if (server && updated) server.death_log = updated.death_log;
    } catch {

    }
    if (serverId === state.activeServerId && state.activeServerTab === "team") {
      renderDeathLog(state.servers.get(serverId));
    }
  });
}

async function checkForUpdates(silent) {
  const btn = el("check-update-btn");
  const status = el("update-status");
  if (state.pendingUpdate) {
    btn.disabled = true;
    btn.textContent = "Installing…";
    status.textContent = "Downloading and installing update…";
    try {
      await invoke("install_pending_update");
    } catch (err) {
      status.textContent = "Update failed.";
      showToast("Update Failed", String(err));
      btn.disabled = false;
      btn.textContent = "Download & Install";
    }
    return;
  }

  btn.disabled = true;
  if (!silent) status.textContent = "Checking for updates…";
  try {
    const update = await invoke("check_for_update");
    if (update) {
      state.pendingUpdate = update;
      status.textContent = `Version ${update.version} is available.`;
      btn.textContent = "Download & Install";
    } else if (!silent) {
      status.textContent = "You're up to date.";
    }
  } catch (err) {
    if (!silent) status.textContent = "Couldn't check for updates.";
  } finally {
    btn.disabled = false;
  }
}

async function loadSettings() {
  state.confirmBeforeExit = await invoke("get_confirm_before_exit").catch(() => true);
  el("confirm-exit-checkbox").checked = state.confirmBeforeExit;

  state.closeToTray = await invoke("get_close_to_tray").catch(() => false);
  el("close-to-tray-checkbox").checked = state.closeToTray;

  const savedAccent = await invoke("get_accent_color").catch(() => null);
  if (savedAccent) {
    applyAccentTheme(savedAccent);
    el("accent-color-input").value = savedAccent;
  } else {
    el("accent-color-input").value = getDefaultAccentHex();
  }

  state.uiDensity = await invoke("get_ui_density").catch(() => "normal");
  applyUiDensity(state.uiDensity);

  state.iconFit = await invoke("get_icon_fit").catch(() => "cover");
  applyIconFit(state.iconFit);

  populateMonumentOverrideSelect();
  const savedMapSettings = await invoke("get_map_settings").catch(() => null);
  if (savedMapSettings) {
    state.mapSettings = {
      grid_color: savedMapSettings.grid_color || null,
      grid_text_color: savedMapSettings.grid_text_color || null,
      monument_text_color: savedMapSettings.monument_text_color || null,
      monument_dot_color: savedMapSettings.monument_dot_color || null,
      train_tunnel_color: savedMapSettings.train_tunnel_color || null,
      monument_colors: savedMapSettings.monument_colors || {},
      show_team: savedMapSettings.show_team !== false,
      show_grid: savedMapSettings.show_grid !== false,
      show_monuments: savedMapSettings.show_monuments !== false,
      show_train_tunnels: savedMapSettings.show_train_tunnels !== false,
    };
  }
  applyMapSettings();
  for (const [id, key] of MAP_COLOR_INPUTS) {
    el(id).value = state.mapSettings[key] || DEFAULT_MAP_COLORS[key];
  }
  renderMonumentOverrideList();
  el("map-show-team-toggle").checked = state.mapSettings.show_team;
  el("map-show-grid-toggle").checked = state.mapSettings.show_grid;
  el("map-show-monuments-toggle").checked = state.mapSettings.show_monuments;
  el("map-show-tunnels-toggle").checked = state.mapSettings.show_train_tunnels;

  state.streamerMode = await invoke("get_streamer_mode").catch(() => false);
  el("streamer-mode-checkbox").checked = state.streamerMode;

  const savedNotif = await invoke("get_notification_settings").catch(() => null);
  if (savedNotif) state.notificationSettings = savedNotif;
  for (const [id, key] of NOTIF_SETTINGS_INPUTS) {
    el(id).checked = state.notificationSettings[key] !== false;
  }

  state.deathHistoryLimit = await invoke("get_death_history_limit").catch(() => 20);
  el("death-history-limit-input").value = state.deathHistoryLimit;

  const version = await getVersion().catch(() => null);
  if (version) el("app-version-hint").textContent = `Version ${version}`;

  state.checkPrereleaseUpdates = await invoke("get_check_prerelease_updates").catch(() => true);
  el("check-prerelease-checkbox").checked = state.checkPrereleaseUpdates;

  state.showMonumentImages = await invoke("get_show_monument_images").catch(() => true);
  el("show-monument-images-checkbox").checked = state.showMonumentImages;

  checkForUpdates(true);
}

window.addEventListener("DOMContentLoaded", async () => {
  wireEvents();
  loadItemsDictionary();
  refreshGameFolderStatus();
  loadSettings();
  state.serverOrder = await invoke("get_server_order").catch(() => []);
  await updateSteamStatus();
  await refreshServers();
  await maybeShowOnboarding();
});
