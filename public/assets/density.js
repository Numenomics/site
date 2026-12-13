// Each example is scaled to its own peak. The drawings illustrate shape only.
const examples = [
  {
    name: "Gaussian mixture",
    marks: [[.27, .26], [-.36, -.28]],
    description: "Two peaks of different heights with a saddle between them.",
    density: (x, y) => Math.exp(-10 * ((x - .27) ** 2 + (y - .26) ** 2))
      + .68 * Math.exp(-8 * ((x + .36) ** 2 + (y + .28) ** 2)),
  },
  {
    name: "Banana distribution",
    marks: [[0, -.25]],
    description: "A narrow ridge follows a curved path.",
    density: (x, y) => Math.exp(-3.2 * x ** 2 - 22 * (y - 1.4 * x ** 2 + .25) ** 2),
  },
  {
    name: "Student’s t",
    marks: [[0, 0]],
    description: "A single peak with heavy tails extending in both directions.",
    density: (x, y) => (1 + 9 * (x ** 2 + y ** 2)) ** -1.5,
  },
];

const figure = document.querySelector("figure");
const canvas = figure.querySelector("canvas");
const ctx = canvas.getContext("2d");
const caption = figure.querySelector("span");
const [previous, next] = figure.querySelectorAll("button");
let index = 0;

function draw() {
  const { name, description, density, marks } = examples[index];
  const colors = getComputedStyle(figure);
  const ink = colors.getPropertyValue("--blue");
  const paper = colors.getPropertyValue("--paper");
  const green = colors.getPropertyValue("--green");
  const signal = colors.getPropertyValue("--signal");

  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 600, 330);
  ctx.lineJoin = "round";
  const project = (x, y, z) => [300 + x * 179 + y * 89, 217 + x * 51 - y * 45 - z];

  function line(color, width, ...points) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const point of points) ctx.lineTo(...point);
    ctx.stroke();
  }

  // The coordinate plane sits just below the mesh.
  ctx.globalAlpha = .6;
  for (let i = -10; i <= 10; i++) {
    const v = i / 10;
    line(green, .65, project(-1, v, 0), project(1, v, 0));
    line(green, .65, project(v, -1, 0), project(v, 1, 0));
  }
  ctx.globalAlpha = 1;

  // Paint cells back to front so a ridge occludes the mesh behind it.
  const steps = 76;
  const point = (x, y) => project(x, y, 28 + 172 * density(x, y));
  const surface = (i, j) => {
    const x = i / steps * 2 - 1;
    const y = j / steps * 2 - 1;
    return point(x, y);
  };
  ctx.fillStyle = paper;
  for (let i = 0; i < steps; i++) {
    for (let j = steps; j > 0; j--) {
      const a = surface(i, j);
      const b = surface(i + 1, j);
      const c = surface(i + 1, j - 1);
      const d = surface(i, j - 1);
      ctx.beginPath();
      ctx.moveTo(...a);
      ctx.lineTo(...b);
      ctx.lineTo(...c);
      ctx.lineTo(...d);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = Math.min(1, .35 + density(i / steps * 2 - 1, j / steps * 2 - 1) * 1.4);
      line(ink, 1.05, a, d);
      if (j % 2 === 0) line(ink, .75, a, b);
      ctx.globalAlpha = 1;
    }
  }

  line(ink, 1, project(-1, -1, 140), project(-1, -1, 0), project(1, -1, 0), project(1, 1, 0));
  ctx.fillStyle = ink;
  ctx.font = "italic 20px Alegreya, serif";
  ctx.fillText("p(θ)", 17, 61);
  ctx.fillText("θ₁", 182, 291);
  ctx.fillText("θ₂", 494, 294);
  ctx.fillStyle = signal;
  for (const [x, y] of marks) {
    ctx.beginPath();
    ctx.arc(...point(x, y), 4.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  canvas.setAttribute("aria-label", description);
  caption.textContent = `Fig. ${index + 1}. ${name}`;
}

function change(delta) {
  index = (index + delta + examples.length) % examples.length;
  draw();
}

previous.addEventListener("click", () => change(-1));
next.addEventListener("click", () => change(1));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);
figure.hidden = false;
document.fonts.load("italic 20px Alegreya").then(draw, draw);
