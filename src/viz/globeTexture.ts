import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { smoothstep } from '../physics/units';

type Coast = readonly (readonly [longitude: number, latitude: number])[];

// Simplified coastline control points in geographic degrees, west/south negative.
const COASTS: readonly Coast[] = [
  // North America, including Central America.
  [
    [-169, 66], [-164, 68], [-162, 71], [-151, 71], [-140, 69], [-131, 70], [-124, 70],
    [-120, 74], [-109, 75], [-98, 73], [-94, 70], [-88, 69], [-83, 65], [-91, 63],
    [-94, 59], [-90, 55], [-83, 55], [-80, 60], [-78, 63], [-72, 62], [-64, 59],
    [-60, 54], [-56, 52], [-59, 50], [-67, 49], [-71, 46], [-66, 45], [-70, 42],
    [-74, 40], [-76, 36], [-80, 32], [-80, 26], [-82, 25], [-84, 29], [-89, 30],
    [-94, 29], [-97, 25], [-97, 21], [-94, 18], [-91, 19], [-90, 22], [-87, 22],
    [-88, 17], [-86, 16], [-83, 15], [-83, 10], [-80, 8], [-77, 8], [-78, 10],
    [-82, 9], [-86, 11], [-90, 14], [-95, 16], [-101, 18], [-105, 21], [-109, 26],
    [-113, 31], [-115, 31], [-111, 25], [-109, 23], [-112, 24], [-115, 27], [-117, 32],
    [-121, 35], [-124, 40], [-124, 48], [-129, 51], [-131, 55], [-137, 59], [-145, 60],
    [-152, 59], [-158, 56], [-164, 55], [-162, 58], [-159, 61], [-166, 61], [-162, 64],
  ],
  // Canadian Arctic and Greenland.
  [[-123, 73], [-125, 76], [-117, 77], [-109, 79], [-98, 79], [-92, 76], [-102, 73], [-113, 72]],
  [[-96, 79], [-87, 82], [-71, 83], [-64, 80], [-74, 77], [-83, 76], [-87, 74]],
  [[-89, 73], [-82, 74], [-74, 72], [-66, 69], [-61, 66], [-66, 62], [-74, 64], [-80, 68]],
  [[-73, 78], [-64, 81], [-50, 82], [-32, 83], [-18, 82], [-21, 77], [-19, 73], [-24, 69],
    [-32, 66], [-42, 60], [-48, 61], [-51, 65], [-53, 70], [-58, 75]],
  [[-25, 65], [-23, 67], [-16, 67], [-13, 65], [-18, 63], [-23, 63]],
  // South America.
  [
    [-77, 8], [-75, 11], [-71, 12], [-70, 10], [-66, 11], [-63, 10], [-59, 8], [-54, 5],
    [-50, 1], [-47, -1], [-43, -2], [-37, -4], [-34, -7], [-36, -12], [-39, -17],
    [-40, -22], [-44, -24], [-48, -28], [-52, -33], [-56, -36], [-62, -39], [-63, -43],
    [-66, -46], [-68, -50], [-67, -54], [-72, -55], [-75, -51], [-75, -45], [-73, -40],
    [-72, -36], [-71, -30], [-70, -24], [-70, -19], [-74, -16], [-77, -12], [-81, -6],
    [-80, -2], [-79, 2],
  ],
  // Africa.
  [
    [-17, 15], [-17, 20], [-13, 27], [-9, 32], [-5, 36], [0, 36], [8, 37], [11, 33],
    [15, 32], [19, 31], [23, 33], [30, 31], [33, 31], [35, 26], [38, 20], [42, 14],
    [44, 11], [51, 12], [49, 6], [44, 1], [40, -4], [39, -10], [41, -14], [36, -19],
    [35, -24], [31, -30], [27, -34], [19, -35], [16, -30], [13, -24], [12, -18],
    [13, -12], [12, -6], [9, -2], [9, 3], [5, 5], [0, 5], [-5, 4], [-9, 5], [-12, 8], [-16, 12],
  ],
  [[49, -12], [51, -16], [49, -21], [46, -25], [43, -24], [44, -19], [47, -16]],
  // Eurasia. Its Pacific coastline extends past +180° and wraps to the left.
  [
    [-10, 36], [-9, 43], [-5, 44], [-2, 47], [-5, 49], [1, 51], [5, 53], [9, 55], [8, 58],
    [5, 58], [5, 62], [10, 65], [16, 69], [26, 71], [34, 70], [42, 67], [47, 68], [53, 68],
    [59, 70], [68, 71], [73, 73], [77, 72], [81, 73], [91, 76], [102, 77], [112, 74],
    [123, 73], [129, 73], [139, 72], [149, 71], [159, 70], [168, 69], [176, 69], [183, 67],
    [190, 66], [186, 64], [179, 65], [174, 63], [170, 61], [165, 60], [162, 57], [162, 54],
    [157, 51], [155, 55], [157, 59], [151, 59], [147, 60], [141, 57], [139, 53], [141, 50],
    [138, 46], [132, 43], [130, 40], [129, 35], [126, 35], [125, 39], [122, 40], [119, 38],
    [122, 37], [121, 32], [122, 30], [119, 26], [116, 23], [111, 21], [108, 22], [106, 20],
    [108, 16], [109, 12], [106, 9], [103, 10], [100, 13], [99, 10], [101, 6], [104, 2],
    [101, 3], [98, 8], [97, 14], [94, 16], [92, 21], [89, 22], [86, 20], [82, 17],
    [80, 13], [77, 8], [75, 12], [73, 17], [72, 21], [68, 23], [66, 25], [62, 25], [58, 27],
    [56, 27], [56, 24], [60, 22], [57, 17], [51, 15], [47, 13], [43, 12], [42, 16], [38, 21],
    [36, 26], [34, 29], [35, 34], [33, 36], [28, 36], [26, 38], [27, 40], [23, 40], [24, 36],
    [21, 37], [19, 41], [15, 45], [13, 45], [15, 41], [17, 39], [15, 38], [12, 42], [9, 44],
    [5, 43], [3, 42], [0, 39], [-5, 36],
  ],
  [[-11, 52], [-10, 55], [-6, 56], [-5, 53], [-7, 51]],
  [[-6, 50], [-4, 54], [-6, 57], [-4, 59], [-1, 58], [-2, 54], [2, 52], [0, 50]],
  [[141, 45], [145, 44], [145, 42], [142, 41], [141, 38], [140, 35], [135, 34], [131, 31],
    [129, 32], [132, 34], [137, 36], [139, 40], [139, 44]],
  [[142, 54], [145, 52], [144, 47], [142, 46], [142, 50]],
  [[120, 25], [122, 25], [121, 22], [120, 22]],
  [[120, 19], [123, 18], [122, 15], [124, 12], [126, 10], [126, 6], [123, 7], [122, 10],
    [119, 12], [120, 15]],
  [[95, 6], [99, 4], [102, 1], [106, -4], [105, -6], [102, -4], [99, 0], [96, 3]],
  [[105, -6], [111, -6], [115, -8], [114, -9], [109, -8], [105, -7]],
  [[109, 2], [114, 5], [118, 7], [119, 4], [117, 1], [116, -4], [112, -3], [110, -1]],
  [[119, 1], [125, 2], [122, 0], [121, -2], [124, -4], [122, -5], [120, -3], [119, -5]],
  [[125, -9], [128, -8], [127, -10], [124, -10]],
  [[131, -1], [135, -2], [137, -1], [141, -3], [145, -5], [147, -8], [151, -10], [147, -10],
    [142, -9], [140, -8], [137, -5], [134, -4], [132, -2]],
  [[79, 10], [82, 8], [81, 6], [79, 6]],
  // Australia, Tasmania and New Zealand.
  [
    [113, -22], [116, -20], [121, -19], [123, -16], [128, -14], [132, -12], [136, -12],
    [137, -16], [141, -17], [142, -11], [145, -15], [147, -19], [151, -23], [153, -28],
    [152, -32], [150, -36], [146, -39], [143, -39], [140, -37], [138, -35], [136, -36],
    [134, -33], [130, -32], [126, -32], [123, -34], [116, -35], [114, -32], [114, -27],
  ],
  [[144, -40], [149, -40], [148, -43], [146, -44], [144, -42]],
  [[173, -34], [177, -37], [179, -38], [176, -41], [174, -41], [175, -38]],
  [[174, -41], [173, -43], [171, -44], [169, -46], [166, -46], [168, -44], [170, -42]],
  // Caribbean and Hawaii.
  [[-85, 22], [-81, 23], [-76, 22], [-74, 20], [-78, 20], [-82, 22]],
  [[-74, 20], [-70, 20], [-68, 19], [-71, 18], [-74, 18]],
  [[-158.5, 21.8], [-157.5, 21.7], [-157.7, 21.2], [-158.4, 21.2]],
  [[-156, 20.3], [-155, 20.2], [-154.7, 19.5], [-155.7, 18.8], [-156, 19.5]],
  // Antarctica, including the peninsula and the Ross and Weddell seas.
  [
    [-181, -77], [-163, -78], [-150, -76], [-137, -75], [-119, -74], [-106, -73], [-94, -73],
    [-82, -73], [-73, -70], [-65, -65], [-59, -63], [-61, -69], [-55, -73], [-45, -77],
    [-32, -77], [-23, -73], [-13, -71], [0, -70], [16, -70], [27, -69], [38, -69],
    [48, -67], [62, -67], [73, -69], [82, -67], [99, -66], [113, -66], [126, -67],
    [142, -67], [153, -69], [164, -71], [170, -75], [179, -77], [181, -77], [181, -91], [-181, -91],
  ],
];

const INLAND_WATER: readonly Coast[] = [
  // Great Lakes, Caspian Sea, Black Sea and Lake Victoria.
  [[-93, 47], [-88, 49], [-84, 47], [-85, 45], [-87, 45], [-86, 42], [-88, 42], [-89, 46]],
  [[-85, 46], [-82, 46], [-81, 43], [-77, 44], [-76, 43], [-82, 41], [-83, 44]],
  [[47, 44], [51, 47], [54, 46], [52, 42], [54, 37], [51, 36], [49, 40]],
  [[28, 42], [31, 45], [36, 46], [40, 43], [41, 41], [36, 41], [32, 42]],
  [[32, 0], [34, 0], [34, -2], [32, -3], [31, -1]],
];

function traceCoasts(
  context: CanvasRenderingContext2D,
  coasts: readonly Coast[],
  width: number,
  height: number,
): void {
  context.beginPath();
  // Draw wrapped copies so the map remains continuous at the antimeridian.
  for (const coast of coasts) {
    for (const shift of [-360, 0, 360]) {
      coast.forEach(([longitude, latitude], index) => {
        const x = (longitude + shift + 180) / 360 * width;
        const y = (90 - latitude) / 180 * height;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.closePath();
    }
  }
}

function makeNoise(columns: number, rows: number, seed: number) {
  const values = new Float32Array(columns * (rows + 1));
  for (let index = 0; index < values.length; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    values[index] = seed / 4294967296;
  }
  return (u: number, v: number): number => {
    const column = Math.floor(u * columns);
    const row = Math.floor(v * rows);
    const nextColumn = (column + 1) % columns;
    const x = smoothstep(0, 1, u * columns - column);
    const y = smoothstep(0, 1, v * rows - row);
    const top = values[row * columns + column] * (1 - x) + values[row * columns + nextColumn] * x;
    const bottom = values[(row + 1) * columns + column] * (1 - x) + values[(row + 1) * columns + nextColumn] * x;
    return top * (1 - y) + bottom * y;
  };
}

// Centers and approximate longitudinal/latitudinal reaches of major dry regions.
const DESERTS = [
  [16, 24, 37, 14], [48, 25, 23, 13], [91, 42, 29, 13], [133, -24, 24, 13],
  [19, -24, 15, 11], [-111, 34, 17, 12], [-70, -25, 9, 20],
];

export function createGlobeTexture(): CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas unavailable for globe texture');

  // Canvas rows run north to south; the texture's Y flip makes v=1 the north pole.
  // Three's sphere places Greenwich at u=0.5 and the antimeridian at u=0/1.
  context.fillStyle = '#000000';
  context.fillRect(0, 0, width, height);
  traceCoasts(context, COASTS, width, height);
  context.lineJoin = 'round';
  context.strokeStyle = '#000060';
  context.lineWidth = 8;
  context.stroke();
  context.strokeStyle = '#0000ff';
  context.lineWidth = 3;
  context.stroke();
  context.fillStyle = '#ff0000';
  context.fill();
  traceCoasts(context, INLAND_WATER, width, height);
  context.fillStyle = '#0000ff';
  context.fill();

  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  const weather = makeNoise(26, 13, 163);
  const terrain = makeNoise(104, 52, 1729);
  const grain = makeNoise(416, 208, 587);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const latitude = 90 - 180 * v;
    const absoluteLatitude = Math.abs(latitude);
    const latitudeVariation = 1 - smoothstep(75, 90, absoluteLatitude);
    const tropical = 1 - smoothstep(12, 50, absoluteLatitude);
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const u = (x + 0.5) / width;
      const land = data[index] / 255;
      const shelf = data[index + 2] / 255;
      const broad = (weather(u, v) - 0.5) * latitudeVariation;
      const detail = (terrain(u, v) - 0.5) * latitudeVariation;
      const flecks = (grain(u, v) - 0.5) * latitudeVariation;
      const waterVariation = 13 * broad + 6 * detail + 4 * flecks;
      const waterRed = 14 + 8 * shelf + waterVariation * 0.3;
      const waterGreen = 42 + 20 * tropical + 23 * shelf + waterVariation;
      const waterBlue = 75 + 19 * tropical + 21 * shelf + waterVariation;
      data[index] = waterRed;
      data[index + 1] = waterGreen;
      data[index + 2] = waterBlue;
      if (land === 0) continue;

      const longitude = 360 * u - 180;
      let aridity = 0;
      for (const [centerLon, centerLat, spanLon, spanLat] of DESERTS) {
        const distance = ((longitude - centerLon) / spanLon) ** 2 + ((latitude - centerLat) / spanLat) ** 2;
        aridity = Math.max(aridity, 1 - smoothstep(0.1, 1.15, distance + broad * 0.4));
      }
      const ice = smoothstep(63, 81, absoluteLatitude + broad * 9 + detail * 4);
      const vegetation = 10 * tropical - 30 * broad - 14 * detail;
      const relief = 23 * broad + 25 * detail + 15 * flecks;
      const red = 62 + 88 * aridity + relief - vegetation;
      const green = 89 + 34 * aridity + relief + vegetation * 0.35;
      const blue = 64 + 17 * aridity + relief - vegetation * 0.5;
      data[index] = waterRed + land * (red + ice * (180 - red) - waterRed);
      data[index + 1] = waterGreen + land * (green + ice * (196 - green) - waterGreen);
      data[index + 2] = waterBlue + land * (blue + ice * (207 - blue) - waterBlue);
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  return texture;
}
