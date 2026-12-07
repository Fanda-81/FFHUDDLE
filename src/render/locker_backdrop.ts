import {
  AmbientLight,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
  SphereGeometry,
} from 'three';
import { getStadiumMeta, type StadiumId } from '../ui/stadiums';

/**
 * Ultra-lightweight low-poly 3D stadium backdrops for the Locker Room Gaussian-blur DOF background.
 * Covers all 5 regular city stadiums (Beijing, Shanghai, Shenzhen, Hangzhou, Melbourne) + 1 Xmas Special!
 */
export function buildLockerBackdropScene(stadiumId: StadiumId): Scene {
  const meta = getStadiumMeta(stadiumId);
  const scene = new Scene();
  scene.background = new Color(meta.skyHex);
  scene.fog = new Fog(meta.horizonHex, 10, 38);

  scene.add(
    new HemisphereLight(new Color(meta.skyHex).lerp(new Color(0xffffff), 0.55), new Color(meta.turfHex), 1.35),
    new AmbientLight(0xffffff, 0.35),
  );
  const sun = new DirectionalLight(stadiumId === 'shanghai' ? 0xd8d2ff : 0xfff3d8, 1.8);
  sun.position.set(6, 12, 8);
  scene.add(sun);

  const root = new Group();
  scene.add(root);

  const turfMat = new MeshStandardMaterial({ color: meta.turfHex, roughness: 0.9 });
  const northMat = new MeshStandardMaterial({ color: meta.northEndHex, roughness: 0.85 });
  const southMat = new MeshStandardMaterial({ color: meta.southEndHex, roughness: 0.85 });
  const bldgMat = new MeshStandardMaterial({ color: meta.buildingHex, roughness: 0.8 });
  const accentMat = new MeshStandardMaterial({ color: meta.accentHex, roughness: 0.65 });
  const glowMat = new MeshBasicMaterial({ color: meta.accentHex });
  const whiteMat = new MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85 });
  const darkMat = new MeshStandardMaterial({ color: 0x1b142e, roughness: 0.9 });

  // Mini low-poly turf & endzone planes
  const turf = new Mesh(new PlaneGeometry(26, 36), turfMat);
  turf.rotation.x = -Math.PI / 2;
  turf.position.set(0, -0.05, -8);
  root.add(turf);

  const endzone = new Mesh(new PlaneGeometry(16, 6), northMat);
  endzone.rotation.x = -Math.PI / 2;
  endzone.position.set(0, -0.02, -16);
  root.add(endzone);

  const stripe = new Mesh(new PlaneGeometry(16, 0.28), whiteMat);
  stripe.rotation.x = -Math.PI / 2;
  stripe.position.set(0, 0.0, -13);
  root.add(stripe);

  // Low-poly stepped bleachers flanking both sides
  for (const s of [-1, 1]) {
    const stand = new Mesh(new BoxGeometry(3.2, 2.1, 18), s < 0 ? southMat : northMat);
    stand.position.set(s * 10.5, 1.0, -11);
    root.add(stand);
  }

  // City-specific iconic low-poly skyline & mood silhouettes (<= 20 primitives!)
  if (stadiumId === 'beijing') {
    // Vermilion rooftop pavilion eaves + courtyard wall + golden roof ridge
    const wall = new Mesh(new BoxGeometry(18, 3.6, 2.5), accentMat);
    wall.position.set(0, 1.8, -22);
    const roof = new Mesh(new ConeGeometry(10.5, 2.4, 4), new MeshStandardMaterial({ color: 0xd99b26, roughness: 0.6 }));
    roof.position.set(0, 4.7, -22);
    roof.rotation.y = Math.PI / 4;
    root.add(wall, roof);
    for (const bx of [-11, 11]) {
      const tower = new Mesh(new BoxGeometry(4.5, 6.2, 4), bldgMat);
      tower.position.set(bx, 3.1, -24);
      root.add(tower);
    }
  } else if (stadiumId === 'shanghai') {
    // Cyber Bund skyline + Oriental Pearl spire silhouette + neon magenta/cyan light bands
    const towers: [number, number, number, number][] = [
      [-10, 10, 3.2, -23],
      [-5.2, 13, 2.8, -24],
      [6.5, 11.5, 3.0, -23],
      [11, 8.5, 3.4, -22],
    ];
    for (const [x, h, w, z] of towers) {
      const t = new Mesh(new BoxGeometry(w, h, 3), bldgMat);
      t.position.set(x, h / 2, z);
      const band = new Mesh(new BoxGeometry(w + 0.12, 0.35, 3.1), glowMat);
      band.position.set(x, h * 0.72, z);
      root.add(t, band);
    }
    // Iconic Pearl spire center-right
    const stem = new Mesh(new CylinderGeometry(0.28, 0.48, 14, 8), whiteMat);
    stem.position.set(1.2, 7, -25);
    const orb1 = new Mesh(new SphereGeometry(1.45, 10, 8), new MeshBasicMaterial({ color: 0xec4899 }));
    orb1.position.set(1.2, 5.4, -25);
    const orb2 = new Mesh(new SphereGeometry(0.95, 10, 8), new MeshBasicMaterial({ color: 0x38bdf8 }));
    orb2.position.set(1.2, 10.6, -25);
    root.add(stem, orb1, orb2);
  } else if (stadiumId === 'hangzhou') {
    // Qiantang winter mist + white-wall pavilion + glowing festive red lanterns
    for (const [hx, r, z] of [[-9, 7, -26], [8, 8.5, -27], [0, 6, -29]] as const) {
      const hill = new Mesh(new SphereGeometry(r, 10, 8), bldgMat);
      hill.scale.set(1.6, 0.55, 0.8);
      hill.position.set(hx, 0.6, z);
      root.add(hill);
    }
    const hall = new Mesh(new BoxGeometry(7, 3.2, 3), whiteMat);
    hall.position.set(-5.5, 1.6, -21);
    const eave = new Mesh(new ConeGeometry(4.8, 1.4, 4), darkMat);
    eave.position.set(-5.5, 3.8, -21);
    eave.rotation.y = Math.PI / 4;
    const tree = new Mesh(new ConeGeometry(2.6, 6.2, 8), new MeshStandardMaterial({ color: 0x1e4d30, roughness: 0.86 }));
    tree.position.set(6.2, 3.1, -20);
    const lantern = new Mesh(new SphereGeometry(0.55, 8, 6), new MeshBasicMaterial({ color: 0xff4422 }));
    lantern.position.set(6.2, 6.4, -20);
    root.add(hall, eave, tree, lantern);
  } else if (stadiumId === 'sydney') {
    // Bright summer harbour + sapphire water band + summer pine tree + coastal apartments
    const bay = new Mesh(new PlaneGeometry(40, 12), new MeshBasicMaterial({ color: 0x1674c4 }));
    bay.rotation.x = -Math.PI / 2;
    bay.position.set(0, -0.01, -24);
    const tree = new Mesh(new ConeGeometry(2.5, 6.0, 8), new MeshStandardMaterial({ color: 0x1c592d, roughness: 0.84 }));
    tree.position.set(-6.8, 3.0, -20);
    const stageRoof = new Mesh(new ConeGeometry(4.6, 1.4, 4), accentMat);
    stageRoof.position.set(4.5, 3.8, -21);
    stageRoof.rotation.y = Math.PI / 4;
    const tower = new Mesh(new BoxGeometry(4.2, 9.5, 3.5), bldgMat);
    tower.position.set(10.5, 4.75, -24);
    root.add(bay, tree, stageRoof, tower);
  } else if (stadiumId === 'oregon') {
    // Misty PNW snow-laden fir forest + warm-window snow-roofed timber clubhouse
    const snowRoofMat = new MeshStandardMaterial({ color: 0xf1f6fb, roughness: 0.9 });
    const firMat = new MeshStandardMaterial({ color: 0x223d31, roughness: 0.88 });
    const cabin = new Mesh(new BoxGeometry(7.2, 3.2, 3.8), bldgMat);
    cabin.position.set(-5.0, 1.6, -21);
    const cabinRoof = new Mesh(new ConeGeometry(5.2, 1.9, 4), snowRoofMat);
    cabinRoof.position.set(-5.0, 4.1, -21);
    cabinRoof.rotation.y = Math.PI / 4;
    const warmWin = new Mesh(new BoxGeometry(1.6, 1.1, 0.2), new MeshBasicMaterial({ color: 0xffd166 }));
    warmWin.position.set(-5.0, 1.8, -19.0);
    root.add(cabin, cabinRoof, warmWin);
    for (const [fx, fh] of [[2.8, 6.5], [6.5, 8.0], [10.2, 7.0], [-10.5, 7.5]] as const) {
      const fir = new Mesh(new ConeGeometry(2.2, fh, 8), firMat);
      fir.position.set(fx, fh * 0.5, -22);
      const cap = new Mesh(new ConeGeometry(1.1, fh * 0.35, 8), snowRoofMat);
      cap.position.set(fx, fh * 0.85, -22);
      root.add(fir, cap);
    }
  } else if (stadiumId === 'shenzhen') {
    // Sleek futuristic glass bay towers + bright cyan light strips
    const bayTowers: [number, number, number][] = [[-9.5, 9.5, 3.2], [-3.8, 14, 3.6], [2.8, 12, 3.2], [9.2, 8.5, 3.4]];
    for (const [x, h, w] of bayTowers) {
      const m = new Mesh(new BoxGeometry(w, h, 3.2), new MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.3 }));
      m.position.set(x, h / 2, -24);
      const strip = new Mesh(new BoxGeometry(0.24, h * 0.85, 3.3), glowMat);
      strip.position.set(x, h / 2, -24);
      root.add(m, strip);
    }
  } else if (stadiumId === 'melbourne') {
    // Sunlit coastal mural blocks + warm golden sun disc
    const sunDisc = new Mesh(new SphereGeometry(3.2, 14, 10), new MeshBasicMaterial({ color: 0xffe48f }));
    sunDisc.position.set(5.5, 9.2, -30);
    root.add(sunDisc);
    const muralCols = [0xf97316, 0x6366f1, 0x10b981, 0xf43f5e, 0xfacc15];
    for (let i = 0; i < 5; i++) {
      const h = 4.2 + (i % 3) * 1.9;
      const blk = new Mesh(new BoxGeometry(3.8, h, 3.0), new MeshStandardMaterial({ color: muralCols[i], roughness: 0.78 }));
      blk.position.set(-9.5 + i * 4.7, h / 2, -22.5);
      root.add(blk);
    }
  } else {
    // Xmas Special: snowy plaza + two glowing pine trees + snow globe silhouette + warm bokeh orbs
    const pineMat = new MeshStandardMaterial({ color: 0x16804a, roughness: 0.85 });
    for (const tx of [-7.2, 7.2]) {
      const c1 = new Mesh(new ConeGeometry(2.4, 3.6, 8), pineMat);
      c1.position.set(tx, 2.2, -20);
      const c2 = new Mesh(new ConeGeometry(1.7, 2.8, 8), pineMat);
      c2.position.set(tx, 4.4, -20);
      const star = new Mesh(new SphereGeometry(0.45, 8, 6), new MeshBasicMaterial({ color: 0xffe659 }));
      star.position.set(tx, 6.1, -20);
      root.add(c1, c2, star);
    }
    const pavilion = new Mesh(new BoxGeometry(10, 4.4, 3.2), whiteMat);
    pavilion.position.set(0, 2.2, -23);
    const snowRoof = new Mesh(new BoxGeometry(10.8, 0.5, 3.8), accentMat);
    snowRoof.position.set(0, 4.65, -23);
    root.add(pavilion, snowRoof);
    for (let i = 0; i < 9; i++) {
      const bulb = new Mesh(new SphereGeometry(0.24, 6, 5), new MeshBasicMaterial({ color: i % 2 === 0 ? 0xffe875 : 0x52e5ff }));
      bulb.position.set(-8 + i * 2, 5.4 - Math.abs(i - 4) * 0.16, -18.5);
      root.add(bulb);
    }
  }

  return scene;
}
