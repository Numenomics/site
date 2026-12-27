// Posterior densities drawn as furrows, with a star above each mode.
// Each example is scaled to its own peak. The drawings illustrate shape only.
//
// The ground is a trapezoid seen from the front: `depth` is its height as a share
// of the canvas, `peak` the height of the tallest density. `cross` adds lines that
// run away from the viewer, for a ridge that the furrows alone would flatten.
const examples = [
  {
    name: "Gaussian mixture",
    marks: [[.3, .2], [-.38, -.25]],
    description: "Two peaks of different heights with a saddle between them.",
    depth: .5,
    peak: .43,
    density: (x, y) => Math.exp(-22 * (x - .3) ** 2 - 8.4 * (y - .2) ** 2)
      + .68 * Math.exp(-18 * (x + .38) ** 2 - 6.6 * (y + .25) ** 2),
  },
  {
    name: "Banana distribution",
    marks: [[0, .5]],
    description: "A narrow ridge follows a curved path, with both arms bending toward the viewer.",
    depth: .68,
    peak: .2,
    cross: true,
    density: (x, y) => Math.exp(-1.7 * x ** 2 - 26 * (y + 1.75 * x ** 2 - .5) ** 2),
  },
  {
    name: "Student’s t",
    marks: [[0, 0]],
    description: "A single peak with heavy tails extending in both directions.",
    depth: .5,
    peak: .48,
    density: (x, y) => (1 + 9 * (x ** 2 + y ** 2)) ** -1.5,
  },
];

const root = document.documentElement;
const figure = document.querySelector(".figure");
const canvas = figure.querySelector("canvas");
const ctx = canvas.getContext("2d");
const caption = figure.querySelector("figcaption span");
const [previous, next] = figure.querySelectorAll("button");
let index = 0;

// The canvas normalises any colour it accepts to #rrggbb.
function color(name) {
  ctx.fillStyle = "#000";
  ctx.fillStyle = getComputedStyle(root).getPropertyValue(`--num-${name}`).trim();
  return ctx.fillStyle;
}

function mix(from, to, amount, alpha) {
  const channel = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
  const [r, g, b] = [1, 3, 5].map((i) =>
    Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * amount));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function draw() {
  const { density, marks, depth, peak, cross } = examples[index];
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const [paper, ink, moss, plum, copper] = ["paper", "ink", "moss", "plum", "copper"].map(color);
  const narrow = width < 600;
  const rows = narrow ? 24 : 34;
  const columns = 160;
  const bottom = height - 26;
  const half = width / 2 - (narrow ? 16 : 26);

  // y runs from -1 at the front to 1 at the back, where the ground is narrower.
  const project = (x, y, z) => {
    const back = (y + 1) / 2;
    const scale = 1 - .2 * back;
    return [
      width / 2 + x * half * scale,
      bottom - back * depth * height - z * peak * height * scale,
    ];
  };
  const point = (x, y) => project(x, y, density(x, y));
  const trace = (points) => {
    ctx.beginPath();
    for (const p of points) ctx.lineTo(...p);
  };
  // Lines turn from moss on flat ground to plum where the density is high.
  const shade = (value) => {
    const amount = Math.min(1, value * 1.9);
    return mix(moss, plum, amount, .5 + .5 * amount);
  };

  // Work from the back: each strip of ground hides what lies behind it.
  const furrow = (y) => Array.from({ length: columns + 1 }, (_, i) => point(i / columns * 2 - 1, y));
  let behind;
  for (let row = rows - 1; row >= 0; row--) {
    const y = row / (rows - 1) * 2 - 1;
    const points = furrow(y);
    if (behind) {
      trace([...points, ...behind.toReversed()]);
      ctx.fillStyle = paper;
      ctx.fill();
      if (cross) {
        for (let i = 0; i <= columns; i += 5) {
          const value = density(i / columns * 2 - 1, y);
          if (value < .06) continue;
          ctx.strokeStyle = mix(moss, plum, Math.min(1, value * 1.9), Math.min(.7, value * 1.5));
          ctx.lineWidth = .8;
          trace([points[i], behind[i]]);
          ctx.stroke();
        }
      }
    }
    const gradient = ctx.createLinearGradient(points[0][0], 0, points[columns][0], 0);
    for (let i = 0; i <= 40; i++) gradient.addColorStop(i / 40, shade(density(i / 20 - 1, y)));
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 1.1;
    trace(points);
    ctx.stroke();
    behind = points;
  }

  // Short axes: height and θ₁ from the front left corner, θ₂ along the right edge.
  const origin = project(-1, -1, 0);
  const up = [origin[0], origin[1] - height * .3];
  const right = project(narrow ? -.72 : -.86, -1, 0);
  const near = project(1, -1, 0);
  const away = project(1, -.1, 0);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.2;
  trace([up, origin, right]);
  ctx.stroke();
  trace([near, away]);
  ctx.stroke();

  ctx.fillStyle = ink;
  const size = narrow ? 16 : 18;
  // Alegreya has no subscript digits, so they are set as small figures.
  const label = (text, x, y, subscript = "") => {
    ctx.font = `italic ${size}px Alegreya, Georgia, serif`;
    ctx.fillText(text, x, y);
    const offset = ctx.measureText(text).width + 1;
    ctx.font = `${size * .68}px Alegreya, Georgia, serif`;
    ctx.fillText(subscript, x + offset, y + size * .22);
  };
  label("p(θ)", up[0] - (narrow ? 12 : 16), up[1] - 8);
  label("θ", right[0] + 6, right[1] + 17, "1");
  label("θ", away[0] + 7, away[1] + 5, "2");

  for (const [x, y] of marks) {
    const [cx, cy] = point(x, y);
    const radius = narrow ? 7 : 8;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? radius * .43 : radius;
      const angle = (i / 5 - .5) * Math.PI;
      ctx.lineTo(cx + r * Math.cos(angle), cy - radius - 4 + r * Math.sin(angle));
    }
    ctx.closePath();
    // A paper outline keeps the furrows behind clear of the star.
    ctx.strokeStyle = paper;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.fillStyle = copper;
    ctx.fill();
  }
}

function show(position) {
  index = (position + examples.length) % examples.length;
  const { name, description } = examples[index];
  canvas.setAttribute("aria-label", `${name}. ${description}`);
  caption.textContent = `Fig. ${index + 1}. ${name}`;
  draw();
}

previous.addEventListener("click", () => show(index - 1));
next.addEventListener("click", () => show(index + 1));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);
new MutationObserver(draw).observe(root, { attributeFilter: ["data-theme"] });
new ResizeObserver(draw).observe(canvas);
addEventListener("resize", draw);
show(0);
document.fonts.load("italic 18px Alegreya", "pθ").then(draw, draw);
