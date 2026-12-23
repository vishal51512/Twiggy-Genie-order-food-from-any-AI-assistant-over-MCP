import * as T from "./three.module.min.js";

// One renderer per page. Meshes and materials are shared across replays.
export function createStage() {
  const renderer = new T.WebGLRenderer({
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-2, 2, 2, -2, 0.1, 30);
  camera.position.z = 9;
  const key = new T.DirectionalLight(0xfff3dc, 2.3);
  key.position.set(-4, 7, 5);
  const rim = new T.DirectionalLight(0xfff9de, 2.8);
  rim.position.set(3, 3, -4);
  scene.add(key, rim, new T.HemisphereLight(0xfffaff, 0xffdec3, 1.65));
  const sphere = new T.SphereGeometry(1, 32, 24);
  const materials = new Map();
  const green = 0x43cc38,
    white = 0xfff8e9,
    dark = 0x24162d,
    gold = 0xffb416,
    jade = 0x00936b;
  function group(parent, x = 0, y = 0, z = 0) {
    const g = new T.Group();
    parent.add(g);
    g.position.set(x, y, z);
    return g;
  }
  function mesh(parent, geo, color, x = 0, y = 0, z = 0) {
    if (!materials.has(color))
      materials.set(
        color,
        new T.MeshStandardMaterial({ color, roughness: 0.38 }),
      );
    const obj = new T.Mesh(geo, materials.get(color));
    obj.position.set(x, y, z);
    parent.add(obj);
    return obj;
  }
  function oval(parent, color, x, y, z, w, h = w, d = w) {
    const obj = mesh(parent, sphere, color, x, y, z);
    obj.scale.set(w, h, d);
    return obj;
  }
  function tube(parent, color, points, r) {
    const curve = new T.CatmullRomCurve3(
      points.map((p) => new T.Vector3(...p)),
    );
    return mesh(parent, new T.TubeGeometry(curve, 25, r, 10, false), color);
  }
  const spark = new T.Shape();
  spark.moveTo(0, 0.26);
  spark.quadraticCurveTo(0.035, 0.04, 0.2, 0);
  spark.quadraticCurveTo(0.035, -0.04, 0, -0.26);
  spark.quadraticCurveTo(-0.035, -0.04, -0.2, 0);
  spark.quadraticCurveTo(-0.035, 0.04, 0, 0.26);
  const star = new T.ExtrudeGeometry(spark, {
    depth: 0.055,
    bevelThickness: 0.025,
    bevelSize: 0.016,
    bevelSegments: 3,
  });
  const stars = [
    mesh(scene, star, gold, -1.37, 0.86),
    mesh(scene, star, gold, 1.35, 0.68),
  ];
  const shadow = oval(scene, 0x603d1a, 0, -1.78, 0, 0.76, 0.085, 0.2);
  shadow.material.transparent = true;
  shadow.material.opacity = 0.13;

  const chef = group(scene);
  // Taper the lower half into a curved genie tail.
  const skin = new T.SphereGeometry(1, 64, 54);
  const pos = skin.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i),
      u = Math.max(0, -y);
    pos.setXYZ(
      i,
      pos.getX(i) * (1 - 0.74 * u ** 3) - 0.51 * u ** 8,
      y - 0.43 * u ** 5,
      pos.getZ(i) * (1 - 0.74 * u ** 3),
    );
  }
  skin.computeVertexNormals();
  const curl = pos.clone();
  for (let i = 0; i < pos.count; i++) {
    const bend = Math.max(0, -pos.getY(i) / 1.43) ** 4;
    curl.setX(i, pos.getX(i) + 0.4 * bend);
  }
  skin.morphAttributes.position = [curl];
  const body = mesh(chef, skin, green);
  const hat = group(chef, -0.18, 0.78, 0);
  hat.rotation.z = 0.2;
  mesh(hat, new T.CylinderGeometry(0.76, 0.67, 0.42, 48), white, 0, 0.08, 0);
  for (let i = -1; i <= 1; i++)
    oval(
      hat,
      white,
      i * 0.46,
      0.39 + (1 - Math.abs(i)) * 0.13,
      0,
      0.44,
      0.4,
      0.55,
    );
  const eyes = [],
    arms = [];
  for (const side of [-1, 1]) {
    const eye = group(chef, 0.31 * side, 0.16, 0.94);
    eyes.push(eye);
    oval(eye, dark, 0, 0, 0, 0.095, 0.15, 0.073);
    oval(eye, white, -0.022, 0.048, 0.065, 0.029);
    oval(
      chef,
      0xff778b,
      0.55 * side,
      -0.07,
      0.823,
      0.15,
      0.082,
      0.056,
    ).rotation.y = side * 0.55;
    const arm = group(chef, side * 0.82, -0.22, 0.03);
    arms.push(arm);
    tube(
      arm,
      green,
      [
        [0, 0, 0],
        [side * 0.29, -0.02, 0.04],
        [side * 0.52, 0.18, 0.1],
      ],
      0.119,
    );
    const hand = group(arm, side * 0.55, 0.22, 0.12);
    oval(hand, green, 0, 0, 0, 0.19, 0.19, 0.145);
    for (let i = -1; i <= 1; i++)
      oval(
        hand,
        green,
        i * 0.126,
        0.17 - Math.abs(i) * 0.045,
        0,
        0.073,
        0.15,
        0.076,
      ).rotation.z = -i * 0.58;
    oval(hand, green, -side * 0.16, 0, 0.08, 0.108, 0.07, 0.07);
  }
  const smile = new T.Shape();
  smile.moveTo(-0.16, 0);
  smile.quadraticCurveTo(0, -0.035, 0.16, 0);
  smile.bezierCurveTo(0.14, -0.24, -0.14, -0.24, -0.16, 0);
  mesh(
    chef,
    new T.ExtrudeGeometry(smile, {
      depth: 0.015,
      bevelThickness: 0.01,
      bevelSize: 0.012,
    }),
    dark,
    0,
    -0.06,
    1,
  );
  oval(chef, 0xff6986, 0, -0.192, 1.026, 0.081, 0.039, 0.02);

  const meal = group(scene);
  mesh(meal, new T.CylinderGeometry(1.24, 0.73, 0.8, 60), jade, 0, -0.63);
  mesh(
    meal,
    new T.TorusGeometry(1.22, 0.07, 12, 64),
    white,
    0,
    -0.22,
  ).rotation.x = Math.PI / 2;
  oval(meal, 0xffcd54, 0, -0.21, 0, 1.16, 0.42, 1.16);
  for (let i = 0; i < 22; i++) {
    const a = i * 2.4,
      r = 0.2 + (0.75 * i) / 22;
    oval(
      meal,
      [green, white, 0xff6425][i % 3],
      r * Math.cos(a),
      0.2 - 0.18 * r * r,
      r * Math.sin(a),
      0.145,
      0.13,
      0.19,
    ).rotation.y = a;
  }
  const lid = group(meal);
  mesh(
    lid,
    new T.SphereGeometry(1.33, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2),
    gold,
  ).scale.y = 0.68;
  mesh(lid, new T.TorusGeometry(1.33, 0.063, 12, 60), 0xff9015).rotation.x =
    Math.PI / 2;
  oval(lid, jade, 0, 1, 0, 0.2, 0.16, 0.2);

  const bag = group(scene);
  mesh(bag, new T.BoxGeometry(1.95, 2, 0.95), 0xffbd55, 0, -0.26);
  for (const z of [-0.35, 0.35]) {
    tube(
      bag,
      jade,
      [
        [-0.5, 0.58, z],
        [-0.45, 1.13, z],
        [0, 1.45, z],
        [0.45, 1.13, z],
        [0.5, 0.58, z],
      ],
      0.083,
    );
  }
  oval(bag, jade, 0, -0.22, 0.48, 0.68, 0.68, 0.08);
  tube(
    bag,
    white,
    [
      [-0.36, -0.2, 0.58],
      [-0.1, -0.43, 0.58],
      [0.37, 0.04, 0.58],
    ],
    0.083,
  );
  const models = { chef, bag, meal };
  const { sin, cos, exp, PI } = Math;
  return {
    canvas,
    resize: (size) => renderer.setSize(size, size, false),
    draw(name, t) {
      for (const [key, g] of Object.entries(models)) g.visible = key === name;
      const fade = Math.min(1, (4.6 - t) * 1.7),
        bob = sin(3 * t) * fade;
      body.morphTargetInfluences[0] = 0.42 + 0.4 * bob;
      chef.position.y = -0.13 + 0.111 * bob;
      chef.rotation.set(0.045, 0.34 * sin(2 * t) * fade, 0.045 * bob);
      hat.rotation.z = 0.2 + 0.06 * sin(4 * t) * fade;
      arms[0].rotation.z =
        -0.49 - 0.31 * sin(12 * t) * Math.max(0, 1 - t / 2.3);
      arms[1].rotation.z = 0.22 + 0.14 * bob;
      for (const eye of eyes)
        eye.scale.y = 1 - 0.95 * exp(-(((t - 1.58) % 2.2) ** 2) / 0.004);
      meal.rotation.set(0.32, 0.38 * bob, 0);
      meal.position.y = -0.36 + 0.065 * bob;
      const lift = 1 - exp(-3 * t) * (cos(5 * t) + 0.6 * sin(5 * t));
      lid.position.set(-0.36 * lift, -0.2 + 1.05 * lift, 0);
      lid.rotation.z = 0.34 * lift;
      bag.rotation.set(
        0.17,
        -0.33 + 2 * PI * exp(-3 * t),
        0.18 * exp(-t) * sin(8 * t),
      );
      bag.position.y = -0.1 + 0.47 * Math.abs(sin(6 * t)) * exp(-1.2 * t);
      shadow.scale.x = 0.76 - 0.1 * bob;
      stars.forEach((s, i) => {
        s.rotation.y = i * 0.35 + 1.1 * bob;
        s.scale.setScalar(0.88 + 0.19 * sin(5 * t + i) * fade);
      });
      renderer.render(scene, camera);
    },
  };
}
