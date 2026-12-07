import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  SphereGeometry,
  TorusGeometry,
  type Texture,
} from 'three';
import type { PerformancePolicy } from '../logic';
import { buildHorizonCyclorama, type CityBackdropTheme } from './cyclorama';
import {
  applyOptionalOutline,
  createGamifiedMaterial,
  createGamifiedTurfTexture,
  type OutlineMode,
} from './gamified_pbr';
import { disposeTree } from './resources';
import type { StreetScene } from './street';

export type CityStadiumId = CityBackdropTheme;

export interface CityLightingPreset {
  skyHex: string;
  fogHex: string;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  ambientColor: number;
  ambientIntensity: number;
  exposure: number;
}

export const CITY_LIGHTING: Record<CityStadiumId, CityLightingPreset> = {
  hangzhou: {
    skyHex: '#d5e0ea',
    fogHex: '#d2dde7',
    fogDensity: 0.0042,
    hemiSky: 0xe6eff8,
    hemiGround: 0x736c5e,
    hemiIntensity: 1.38,
    sunColor: 0xfff0dc,
    sunIntensity: 1.85,
    sunPos: [-22, 28, 16],
    ambientColor: 0xdde6f0,
    ambientIntensity: 0.36,
    exposure: 1.08,
  },
  sydney: {
    skyHex: '#4ea8ef',
    fogHex: '#bfe1fa',
    fogDensity: 0.0023,
    hemiSky: 0xccecff,
    hemiGround: 0x8b6c52,
    hemiIntensity: 1.32,
    sunColor: 0xfff7e4,
    sunIntensity: 2.75,
    sunPos: [-16, 40, 14],
    ambientColor: 0xeef8ff,
    ambientIntensity: 0.3,
    exposure: 1.12,
  },
  oregon: {
    skyHex: '#bfd0e2',
    fogHex: '#ccd9e6',
    fogDensity: 0.0052,
    hemiSky: 0xd8e8f8,
    hemiGround: 0x7c8a96,
    hemiIntensity: 1.45,
    sunColor: 0xe8f2ff,
    sunIntensity: 1.65,
    sunPos: [-20, 26, 18],
    ambientColor: 0xd8e4f0,
    ambientIntensity: 0.42,
    exposure: 1.08,
  },
};

export function isCityStadium(id: string): id is CityStadiumId {
  return id === 'hangzhou' || id === 'sydney' || id === 'oregon';
}

function tagHero(mesh: Mesh): Mesh {
  mesh.userData.heroOutline = true;
  return mesh;
}

/**
 * Builds one of the 3 Gamified-PBR 3-layer city stadiums:
 *   Near: standard PBR football pitch (roughness >= 0.84, flip-aware, snowBlend support)
 *   Mid:  3D hero landmarks (tagged for optional outline) + InstancedMesh repeated props
 *   Far:  Dual-layer 2.5D curved horizon cyclorama with FogExp2 seamless blend
 */
export function buildCityStadium(
  id: CityStadiumId,
  initialOutline: OutlineMode = 'subtle-ink',
  initialPolicy?: PerformancePolicy,
): StreetScene {
  const root = new Group();
  root.name = `city_stadium_${id}`;
  const decorGroup = new Group();
  decorGroup.name = `city_decor_${id}`;
  root.add(decorGroup);

  const ownedTextures: Texture[] = [];
  const lightPreset = CITY_LIGHTING[id];

  // 1. Far Layer: Dual-layer 2.5D Horizon Cyclorama
  const cyclorama = buildHorizonCyclorama({
    theme: id,
    fogHex: lightPreset.fogHex,
    skyTopHex: id === 'sydney' ? '#2584dc' : id === 'hangzhou' ? '#b8cadc' : '#9bb3c9',
    skyMidHex: lightPreset.skyHex,
    horizonHex: id === 'sydney' ? '#c8e9ff' : id === 'hangzhou' ? '#e3ebf2' : '#dde7f0',
  });
  root.add(cyclorama.root);

  // 2. Near Layer: High-Resolution Realistic Gamified PBR Turf (ALWAYS preserved across all tiers!)
  const turfCfg =
    id === 'hangzhou'
      ? {
          stripeA: '#6b7e43',
          stripeB: '#7a8e4e',
          endzoneNorth: '#4d6134',
          endzoneSouth: '#4d6134',
          northText: 'HANGZHOU',
          southText: 'QIANTANG',
          snowBlend: 0,
        }
      : id === 'sydney'
        ? {
            stripeA: '#559b2d',
            stripeB: '#66ad38',
            endzoneNorth: '#3c7a24',
            endzoneSouth: '#3c7a24',
            northText: 'SYDNEY BAY',
            southText: 'SUMMER 5V5',
            snowBlend: 0,
          }
        : {
            stripeA: '#435e34',
            stripeB: '#4f6b3e',
            endzoneNorth: '#354d2b',
            endzoneSouth: '#354d2b',
            northText: 'OREGON',
            southText: 'SNOW BOWL',
            snowBlend: 0.68,
          };

  const fieldTexNormal = createGamifiedTurfTexture(turfCfg, false);
  const fieldTexFlipped = createGamifiedTurfTexture(turfCfg, true);
  ownedTextures.push(fieldTexNormal, fieldTexFlipped);

  const fieldMat = createGamifiedMaterial({
    color: 0xffffff,
    map: fieldTexNormal,
    roughness: id === 'oregon' ? 0.88 : 0.84,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  const field = new Mesh(new PlaneGeometry(20, 33), fieldMat);
  field.rotation.x = -Math.PI / 2;
  field.position.y = 0.045;
  field.receiveShadow = true;
  root.add(field);
  let fieldFlipped = false;

  // Ground plane extending seamlessly into FogExp2
  const groundColor = id === 'hangzhou' ? 0xa99f78 : id === 'sydney' ? 0x6ea643 : 0xe4edf6;
  const groundMat = createGamifiedMaterial({
    color: groundColor,
    roughness: id === 'oregon' ? 0.92 : 0.88,
    metalness: 0,
    envMapIntensity: 0.3,
  });
  const ground = new Mesh(new PlaneGeometry(260, 260), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.04;
  ground.receiveShadow = true;
  root.add(ground);

  // Helper to place hero boxes cleanly
  const heroBox = (
    parent: Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: MeshStandardMaterial,
    outline = true,
  ) => {
    const m = new Mesh(new BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    if (outline) tagHero(m);
    parent.add(m);
    return m;
  };

  // Optional water shimmer & snowfall particle refs
  let waterMesh: Mesh | undefined;
  let snowPoints: Points | undefined;
  let snowTotalCount = 0;

  // =========================================================================
  // STADIUM 1: HANGZHOU · 钱塘冬日 (Reference Image 1)
  // =========================================================================
  if (id === 'hangzhou') {
    const whiteWall = createGamifiedMaterial({ color: 0xedeae2, roughness: 0.84, rimColor: 0xfff3e0 });
    const darkTile = createGamifiedMaterial({ color: 0x2c333d, roughness: 0.68, rimColor: 0xb8d4f0 });
    const stoneGray = createGamifiedMaterial({ color: 0xbec5cc, roughness: 0.82 });
    const darkWood = createGamifiedMaterial({ color: 0x4b2e22, roughness: 0.78 });
    const festiveRed = createGamifiedMaterial({ color: 0xd6242c, roughness: 0.56, rimColor: 0xffc8a8 });
    const lanternGlow = createGamifiedMaterial({
      color: 0xff3b2f,
      roughness: 0.4,
      emissive: 0xff4422,
      emissiveIntensity: 0.9,
    });
    const goldMat = createGamifiedMaterial({ color: 0xf4c430, roughness: 0.32, metalness: 0.45 });
    const pineMat = createGamifiedMaterial({ color: 0x1e4d30, roughness: 0.86 });
    const willowMat = createGamifiedMaterial({ color: 0x9b9846, roughness: 0.88 });
    const pandaWhite = createGamifiedMaterial({ color: 0xf8fafc, roughness: 0.72 });
    const pandaBlack = createGamifiedMaterial({ color: 0x1c1e24, roughness: 0.72 });

    // Stone-paved riverside promenade on East & South
    const plazaEast = new Mesh(new PlaneGeometry(26, 54), stoneGray);
    plazaEast.rotation.x = -Math.PI / 2;
    plazaEast.position.set(23.5, -0.01, 2);
    plazaEast.receiveShadow = true;
    decorGroup.add(plazaEast);

    // Qiantang River inlet water surface on West & North-West
    const riverMat = createGamifiedMaterial({
      color: 0x89a9be,
      roughness: 0.24,
      metalness: 0.12,
      envMapIntensity: 1.0,
    });
    waterMesh = new Mesh(new PlaneGeometry(88, 120), riverMat);
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.set(-56, -0.02, -32);
    decorGroup.add(waterMesh);

    // Left Midground Hero: Jiangnan White-Wall Dark-Tile Courtyard Halls (白墙黛瓦)
    const hallGroup = new Group();
    heroBox(hallGroup, -18.5, 1.6, -2.5, 5.2, 3.2, 7.6, whiteWall, true);
    const roof1 = tagHero(new Mesh(new ConeGeometry(4.8, 1.8, 4), darkTile));
    roof1.position.set(-18.5, 4.1, -2.5);
    roof1.rotation.y = Math.PI / 4;
    roof1.scale.set(0.95, 1, 1.35);
    hallGroup.add(roof1);
    heroBox(hallGroup, -17.2, 1.2, 4.2, 3.8, 2.4, 4.8, whiteWall, true);
    const roof2 = tagHero(new Mesh(new ConeGeometry(3.4, 1.4, 4), darkTile));
    roof2.position.set(-17.2, 3.1, 4.2);
    roof2.rotation.y = Math.PI / 4;
    hallGroup.add(roof2);
    decorGroup.add(hallGroup);

    // Left Midground Hero: Curved Stone Arch Bridge (石拱桥)
    const bridge = tagHero(new Mesh(new TorusGeometry(3.6, 0.55, 8, 20, Math.PI), stoneGray));
    bridge.position.set(-20.2, 0.1, -11.8);
    bridge.rotation.y = 0.28;
    bridge.scale.set(1.15, 0.72, 1.6);
    decorGroup.add(bridge);

    // Left Midground Hero: Double-Eave Lakeside Pavilion (飞檐凉亭)
    const pavX = -16.8;
    const pavZ = -18.8;
    heroBox(decorGroup, pavX, 0.3, pavZ, 4.2, 0.6, 4.2, stoneGray, true);
    for (const px of [-1.4, 1.4]) {
      for (const pz of [-1.4, 1.4]) {
        const col = new Mesh(new CylinderGeometry(0.14, 0.16, 3.0, 8), darkWood);
        col.position.set(pavX + px, 2.0, pavZ + pz);
        col.castShadow = true;
        decorGroup.add(col);
      }
    }
    const eave1 = tagHero(new Mesh(new ConeGeometry(3.4, 1.35, 6), darkTile));
    eave1.position.set(pavX, 3.9, pavZ);
    const eave2 = tagHero(new Mesh(new ConeGeometry(2.3, 1.25, 6), darkTile));
    eave2.position.set(pavX, 5.0, pavZ);
    decorGroup.add(eave1, eave2);

    // InstancedMesh: Golden-yellow Winter Weeping Willows along west bank (14 trees)
    const willowCoords: [number, number, number][] = [
      [-15.5, -15.5, 1.1],
      [-14.2, -9.5, 1.0],
      [-16.4, -6.2, 0.9],
      [-15.8, 9.8, 1.25],
      [-18.5, 13.5, 1.15],
      [-12.8, -22.5, 1.0],
      [-7.5, -23.2, 0.95],
      [-2.0, -23.8, 1.1],
      [4.5, -23.5, 1.2],
      [9.5, -22.2, 1.05],
      [-22.5, 2.0, 1.1],
      [-23.5, -6.5, 1.0],
      [-21.0, 11.2, 1.1],
      [15.2, -21.5, 1.15],
    ];
    const trunkInst = new InstancedMesh(new CylinderGeometry(0.2, 0.32, 2.6, 7), darkWood, willowCoords.length);
    const crownInst = new InstancedMesh(new SphereGeometry(1.75, 9, 7), willowMat, willowCoords.length);
    const dummy = new Object3D();
    willowCoords.forEach(([tx, tz, sc], idx) => {
      dummy.position.set(tx, 1.2 * sc, tz);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(tx, 3.3 * sc, tz);
      dummy.scale.set(sc * 1.15, sc * 1.3, sc * 1.15);
      dummy.updateMatrix();
      crownInst.setMatrixAt(idx, dummy.matrix);
    });
    decorGroup.add(trunkInst, crownInst);

    // Right Midground Hero: Giant Realistic Conifer Christmas Tree with Glowing Red Lanterns
    const treeX = 18.8;
    const treeZ = -9.5;
    const baseCollar = tagHero(new Mesh(new CylinderGeometry(2.6, 2.8, 0.95, 18), festiveRed));
    baseCollar.position.set(treeX, 0.48, treeZ);
    decorGroup.add(baseCollar);
    for (let i = 0; i < 4; i++) {
      const r = 3.1 - i * 0.65;
      const h = 3.2;
      const cone = new Mesh(new ConeGeometry(r, h, 14), pineMat);
      cone.position.set(treeX, 2.3 + i * 2.05, treeZ);
      cone.castShadow = true;
      decorGroup.add(cone);
    }
    const starTop = tagHero(new Mesh(new SphereGeometry(0.45, 8, 6), goldMat));
    starTop.position.set(treeX, 10.2, treeZ);
    decorGroup.add(starTop);

    // InstancedMesh: 24 glowing red Chinese lanterns around the Christmas tree
    const lanterns = new InstancedMesh(new SphereGeometry(0.22, 8, 6), lanternGlow, 24);
    for (let i = 0; i < 24; i++) {
      const layer = Math.floor(i / 6);
      const ang = (i % 6) * (Math.PI / 3) + layer * 0.5;
      const rad = 2.65 - layer * 0.56;
      dummy.position.set(treeX + Math.cos(ang) * rad, 2.2 + layer * 1.9, treeZ + Math.sin(ang) * rad);
      dummy.scale.set(1, 1.25, 1);
      dummy.updateMatrix();
      lanterns.setMatrixAt(i, dummy.matrix);
    }
    decorGroup.add(lanterns);

    // Warm festive red point light near tree & market
    const warmLight = new PointLight(0xff7448, 2.4, 28, 1.6);
    warmLight.position.set(treeX - 2.5, 4.5, treeZ + 4);
    decorGroup.add(warmLight);

    // Right Midground Hero: Cute Panda Mascot & Festive Red Arch
    const pandaX = 16.5;
    const pandaZ = 2.8;
    const pBody = tagHero(new Mesh(new SphereGeometry(0.95, 12, 10), pandaWhite));
    pBody.position.set(pandaX, 1.1, pandaZ);
    const pHead = tagHero(new Mesh(new SphereGeometry(0.72, 12, 10), pandaWhite));
    pHead.position.set(pandaX, 2.35, pandaZ);
    const pHat = tagHero(new Mesh(new ConeGeometry(0.55, 0.9, 10), festiveRed));
    pHat.position.set(pandaX, 3.2, pandaZ);
    const pEarL = new Mesh(new SphereGeometry(0.24, 8, 6), pandaBlack);
    pEarL.position.set(pandaX - 0.55, 2.9, pandaZ);
    const pEarR = new Mesh(new SphereGeometry(0.24, 8, 6), pandaBlack);
    pEarR.position.set(pandaX + 0.55, 2.9, pandaZ);
    const arch = tagHero(new Mesh(new TorusGeometry(2.2, 0.32, 8, 20, Math.PI), festiveRed));
    arch.position.set(pandaX + 2.8, 0.2, pandaZ + 1.8);
    arch.rotation.y = -0.35;
    decorGroup.add(pBody, pHead, pHat, pEarL, pEarR, arch);

    // InstancedMesh: 14 Red & White Pitched-Roof Christmas Wooden Chalet Market Booths (2 neat rows!)
    const boothCount = 14;
    const boothBodyInst = new InstancedMesh(new BoxGeometry(1.7, 1.8, 1.6), darkWood, boothCount);
    const boothRoofRed = new InstancedMesh(new ConeGeometry(1.42, 0.95, 4), festiveRed, 7);
    const boothRoofWhite = new InstancedMesh(new ConeGeometry(1.42, 0.95, 4), whiteWall, 7);
    let rIdx = 0;
    let wIdx = 0;
    for (let i = 0; i < boothCount; i++) {
      const row = Math.floor(i / 7);
      const col = i % 7;
      const bx = 13.8 + row * 2.5;
      const bz = 6.2 + col * 2.05;
      dummy.position.set(bx, 0.9, bz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      boothBodyInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(bx, 2.25, bz);
      dummy.rotation.set(0, Math.PI / 4, 0);
      dummy.updateMatrix();
      if ((row + col) % 2 === 0 && rIdx < 7) boothRoofRed.setMatrixAt(rIdx++, dummy.matrix);
      else if (wIdx < 7) boothRoofWhite.setMatrixAt(wIdx++, dummy.matrix);
    }
    boothBodyInst.castShadow = true;
    boothRoofRed.castShadow = true;
    boothRoofWhite.castShadow = true;
    decorGroup.add(boothBodyInst, boothRoofRed, boothRoofWhite);
  }

  // =========================================================================
  // STADIUM 2: SYDNEY · 盛夏海湾 (Reference Image 2)
  // =========================================================================
  else if (id === 'sydney') {
    const trackMat = createGamifiedMaterial({ color: 0xb85d44, roughness: 0.86, metalness: 0 });
    const whiteMat = createGamifiedMaterial({ color: 0xf8fafc, roughness: 0.72, rimColor: 0xffffff });
    const redMat = createGamifiedMaterial({ color: 0xdf2630, roughness: 0.6, rimColor: 0xffd1c1 });
    const darkStage = createGamifiedMaterial({ color: 0x222630, roughness: 0.7 });
    const pineMat = createGamifiedMaterial({ color: 0x1c592d, roughness: 0.84 });
    const eucMat = createGamifiedMaterial({ color: 0x4f8a34, roughness: 0.86 });
    const barkMat = createGamifiedMaterial({ color: 0x6e553e, roughness: 0.9 });
    const koalaGray = createGamifiedMaterial({ color: 0x86909c, roughness: 0.75, rimColor: 0xe6f2ff });
    const rooTan = createGamifiedMaterial({ color: 0xc97e42, roughness: 0.72, rimColor: 0xffe4b8 });
    const surfCyan = createGamifiedMaterial({ color: 0x14b8e8, roughness: 0.35, metalness: 0.1 });

    // Signature Terracotta / Red-Brown Running Track Apron wrapping the emerald turf (kept in core root!)
    const track = new Mesh(new PlaneGeometry(25.2, 39.2), trackMat);
    track.rotation.x = -Math.PI / 2;
    track.position.y = 0.015;
    track.receiveShadow = true;
    root.add(track);

    // Sapphire Bay Water on North-West horizon
    const bayMat = createGamifiedMaterial({
      color: 0x1674c4,
      roughness: 0.2,
      metalness: 0.15,
      envMapIntensity: 1.1,
    });
    waterMesh = new Mesh(new PlaneGeometry(160, 90), bayMat);
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.set(-34, -0.02, -74);
    decorGroup.add(waterMesh);

    // Left-North Hero: Giant Summer Conifer Christmas Tree + Surfing Santa + Surfboard Snowman
    const tx = -17.4;
    const tz = -10.5;
    for (let i = 0; i < 4; i++) {
      const cone = new Mesh(new ConeGeometry(3.0 - i * 0.62, 3.1, 14), pineMat);
      cone.position.set(tx, 1.9 + i * 2.0, tz);
      cone.castShadow = true;
      decorGroup.add(cone);
    }
    const silverStar = tagHero(new Mesh(new SphereGeometry(0.45, 8, 6), whiteMat));
    silverStar.position.set(tx, 9.7, tz);
    decorGroup.add(silverStar);

    // Surfing Santa & Surfboard Snowman
    const santaBody = tagHero(new Mesh(new SphereGeometry(1.0, 12, 10), redMat));
    santaBody.position.set(-16.2, 1.2, 2.5);
    const santaHead = tagHero(new Mesh(new SphereGeometry(0.62, 10, 8), whiteMat));
    santaHead.position.set(-16.2, 2.45, 2.5);
    const surfboard = tagHero(new Mesh(new BoxGeometry(0.9, 2.6, 0.18), surfCyan));
    surfboard.position.set(-14.6, 1.4, -1.2);
    surfboard.rotation.z = -0.18;
    const snowSurfer = tagHero(new Mesh(new SphereGeometry(0.85, 10, 8), whiteMat));
    snowSurfer.position.set(-15.2, 1.1, -1.2);
    decorGroup.add(santaBody, santaHead, surfboard, snowSurfer);

    // North Hero: Giant Inflatable Koala, Kangaroo & Red-Roofed Outdoor Concert Stage!
    const koalaBody = tagHero(new Mesh(new SphereGeometry(1.25, 12, 10), koalaGray));
    koalaBody.position.set(-5.8, 1.4, -22.8);
    const koalaEarL = new Mesh(new SphereGeometry(0.55, 8, 6), koalaGray);
    koalaEarL.position.set(-6.9, 2.45, -22.8);
    const koalaEarR = new Mesh(new SphereGeometry(0.55, 8, 6), koalaGray);
    koalaEarR.position.set(-4.7, 2.45, -22.8);

    const rooBody = tagHero(new Mesh(new SphereGeometry(1.2, 12, 10), rooTan));
    rooBody.position.set(-1.2, 1.4, -23.0);
    rooBody.scale.set(0.9, 1.25, 0.9);
    const rooHead = tagHero(new Mesh(new SphereGeometry(0.65, 10, 8), rooTan));
    rooHead.position.set(-1.2, 2.95, -23.0);
    decorGroup.add(koalaBody, koalaEarL, koalaEarR, rooBody, rooHead);

    // Red-roofed Outdoor Stage
    const stageX = 6.4;
    const stageZ = -22.4;
    heroBox(decorGroup, stageX, 0.55, stageZ, 7.6, 1.1, 4.4, darkStage, true);
    heroBox(decorGroup, stageX, 2.4, stageZ - 1.9, 7.4, 3.2, 0.35, darkStage, false);
    const stageRoof = tagHero(new Mesh(new ConeGeometry(5.6, 1.6, 4), redMat));
    stageRoof.position.set(stageX, 4.5, stageZ);
    stageRoof.rotation.y = Math.PI / 4;
    stageRoof.scale.set(1.25, 1, 0.78);
    decorGroup.add(stageRoof);

    // InstancedMesh: 8 Red & White Festival Pop-up Tents along East promenade!
    const tentCount = 8;
    const tentRoofRed = new InstancedMesh(new ConeGeometry(1.85, 1.1, 4), redMat, 4);
    const tentRoofWhite = new InstancedMesh(new ConeGeometry(1.85, 1.1, 4), whiteMat, 4);
    const tentPosts = new InstancedMesh(new CylinderGeometry(0.06, 0.06, 2.1, 6), whiteMat, tentCount * 4);
    const dummy = new Object3D();
    let rI = 0;
    let wI = 0;
    let pI = 0;
    for (let i = 0; i < tentCount; i++) {
      const tx2 = 16.4;
      const tz2 = -11.5 + i * 3.35;
      dummy.position.set(tx2, 2.45, tz2);
      dummy.rotation.set(0, Math.PI / 4, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      if (i % 2 === 0) tentRoofRed.setMatrixAt(rI++, dummy.matrix);
      else tentRoofWhite.setMatrixAt(wI++, dummy.matrix);
      for (const ox of [-1.1, 1.1]) {
        for (const oz of [-1.1, 1.1]) {
          dummy.position.set(tx2 + ox, 1.05, tz2 + oz);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          tentPosts.setMatrixAt(pI++, dummy.matrix);
        }
      }
    }
    tentRoofRed.castShadow = true;
    tentRoofWhite.castShadow = true;
    decorGroup.add(tentRoofRed, tentRoofWhite, tentPosts);

    // InstancedMesh: 18 Coastal Eucalyptus & Park Trees framing perimeter
    const treePts: [number, number, number][] = [
      [-18, -19, 1.3],
      [-12, -23, 1.2],
      [-21, -5, 1.4],
      [-20, 7, 1.25],
      [-18, 15, 1.3],
      [-13, 21, 1.1],
      [14, -19, 1.2],
      [19, -15, 1.3],
      [21, -4, 1.15],
      [21, 8, 1.2],
      [18, 17, 1.35],
      [12, 22, 1.1],
      [-24, -13, 1.35],
      [-24, 2, 1.2],
      [24, -9, 1.3],
      [24, 3, 1.25],
      [23, 14, 1.2],
      [-6, 23, 1.15],
    ];
    const eucTrunks = new InstancedMesh(new CylinderGeometry(0.22, 0.34, 3.2, 7), barkMat, treePts.length);
    const eucCrowns = new InstancedMesh(new SphereGeometry(2.1, 10, 8), eucMat, treePts.length);
    treePts.forEach(([ex, ez, sc], i) => {
      dummy.position.set(ex, 1.5 * sc, ez);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      eucTrunks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(ex, 4.1 * sc, ez);
      dummy.scale.set(sc * 1.15, sc * 0.95, sc * 1.15);
      dummy.updateMatrix();
      eucCrowns.setMatrixAt(i, dummy.matrix);
    });
    decorGroup.add(eucTrunks, eucCrowns);
  }

  // =========================================================================
  // STADIUM 3: OREGON · 森林雪季 (Reference Image 3)
  // =========================================================================
  else {
    const timberMat = createGamifiedMaterial({ color: 0x8f8272, roughness: 0.82, rimColor: 0xdbeafe });
    const snowMat = createGamifiedMaterial({ color: 0xf1f6fb, roughness: 0.9, metalness: 0 });
    const warmWindow = createGamifiedMaterial({
      color: 0xffe49e,
      roughness: 0.25,
      emissive: 0xffc65c,
      emissiveIntensity: 1.15,
    });
    const darkTrim = createGamifiedMaterial({ color: 0x3b3532, roughness: 0.78 });
    const firMat = createGamifiedMaterial({ color: 0x223d31, roughness: 0.88 });
    const trunkMat = createGamifiedMaterial({ color: 0x4b382b, roughness: 0.92 });
    const santaRed = createGamifiedMaterial({ color: 0xd92632, roughness: 0.62 });
    const tableWood = createGamifiedMaterial({ color: 0x7c5b40, roughness: 0.86 });

    // Top-Left Midground Hero: Snow-Roofed American Timber Clubhouse with Warm Glowing Windows!
    const chX = -15.6;
    const chZ = -18.4;
    heroBox(decorGroup, chX, 1.7, chZ, 8.2, 3.4, 5.2, timberMat, true);
    // Thick snow-covered pitched gable roof
    const chRoof = tagHero(new Mesh(new ConeGeometry(6.2, 2.2, 4), snowMat));
    chRoof.position.set(chX, 4.45, chZ);
    chRoof.rotation.y = Math.PI / 4;
    chRoof.scale.set(1.22, 1.0, 0.82);
    decorGroup.add(chRoof);
    // Warm glowing clubhouse windows + doorway
    for (const wx of [-2.4, 2.4]) {
      const win = new Mesh(new BoxGeometry(1.5, 1.15, 0.14), warmWindow);
      win.position.set(chX + wx, 1.85, chZ + 2.62);
      decorGroup.add(win);
    }
    heroBox(decorGroup, chX, 1.3, chZ + 2.62, 1.45, 2.4, 0.14, darkTrim, false);
    const cabinGlow = new PointLight(0xffcb6e, 2.5, 22, 1.5);
    cabinGlow.position.set(chX, 2.8, chZ + 4.4);
    decorGroup.add(cabinGlow);

    // Doorway Santa & Snowman flanking the clubhouse entrance
    const oSanta = tagHero(new Mesh(new SphereGeometry(0.68, 10, 8), santaRed));
    oSanta.position.set(chX - 1.5, 0.9, chZ + 3.4);
    const oSnow = tagHero(new Mesh(new SphereGeometry(0.62, 10, 8), snowMat));
    oSnow.position.set(chX + 3.6, 0.85, chZ + 3.2);
    decorGroup.add(oSanta, oSnow);

    // InstancedMesh: 48 Snow-Laden Pacific Northwest Douglas Fir Trees (keeping immediate sidelines open!)
    const firPositions: [number, number, number][] = [];
    let s = 8842;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 48; i++) {
      let fx = 0;
      let fz = 0;
      if (i < 22) {
        // Dense majestic fir forest behind North endzone
        fx = -28 + (i / 21) * 56 + (rnd() - 0.5) * 2.5;
        fz = -24.5 - rnd() * 14;
      } else if (i < 35) {
        // Far West treeline (well clear of sideline camera!)
        fx = -20.5 - rnd() * 12;
        fz = -14 + ((i - 22) / 12) * 34;
      } else {
        // Far East treeline (well clear of sideline camera!)
        fx = 20.5 + rnd() * 12;
        fz = -14 + ((i - 35) / 12) * 34;
      }
      firPositions.push([fx, fz, 0.95 + rnd() * 0.85]);
    }

    const firTrunks = new InstancedMesh(new CylinderGeometry(0.22, 0.34, 2.4, 6), trunkMat, firPositions.length);
    const firLow = new InstancedMesh(new ConeGeometry(2.1, 4.2, 8), firMat, firPositions.length);
    const firHigh = new InstancedMesh(new ConeGeometry(1.55, 3.6, 8), firMat, firPositions.length);
    const firSnowCap = new InstancedMesh(new ConeGeometry(1.05, 2.1, 8), snowMat, firPositions.length);
    const dummy = new Object3D();
    firPositions.forEach(([fx, fz, sc], i) => {
      dummy.position.set(fx, 1.1 * sc, fz);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      firTrunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(fx, 3.3 * sc, fz);
      dummy.updateMatrix();
      firLow.setMatrixAt(i, dummy.matrix);

      dummy.position.set(fx, 5.4 * sc, fz);
      dummy.updateMatrix();
      firHigh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(fx, 6.45 * sc, fz);
      dummy.updateMatrix();
      firSnowCap.setMatrixAt(i, dummy.matrix);
    });
    decorGroup.add(firTrunks, firLow, firHigh, firSnowCap);

    // InstancedMesh: 8 Snow-Topped Wooden Picnic Tables around outer lawn
    const tableCoords: [number, number][] = [
      [-15.5, -10.5],
      [-16.2, -5.2],
      [-15.4, 4.5],
      [-16.0, 11.2],
      [15.6, -10.2],
      [16.1, -3.5],
      [15.8, 5.4],
      [15.4, 12.0],
    ];
    const tableBaseInst = new InstancedMesh(new BoxGeometry(1.6, 0.72, 2.2), tableWood, tableCoords.length);
    const tableSnowInst = new InstancedMesh(new BoxGeometry(1.72, 0.14, 2.32), snowMat, tableCoords.length);
    tableCoords.forEach(([tx2, tz2], i) => {
      dummy.position.set(tx2, 0.36, tz2);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tableBaseInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(tx2, 0.78, tz2);
      dummy.updateMatrix();
      tableSnowInst.setMatrixAt(i, dummy.matrix);
    });
    decorGroup.add(tableBaseInst, tableSnowInst);

    // Lightweight Snowfall Particle System (halved density on mobile-mid, culled on mobile-low!)
    snowTotalCount = 360;
    const pos = new Float32Array(snowTotalCount * 3);
    for (let i = 0; i < snowTotalCount; i++) {
      pos[i * 3] = (rnd() - 0.5) * 62;
      pos[i * 3 + 1] = rnd() * 18;
      pos[i * 3 + 2] = (rnd() - 0.5) * 62;
    }
    const snowGeo = new BufferGeometry();
    snowGeo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    snowPoints = new Points(
      snowGeo,
      new PointsMaterial({ size: 0.18, color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    root.add(snowPoints);
  }

  let currentOutline: OutlineMode = initialOutline;
  const applyOutline = (mode: OutlineMode) => {
    currentOutline = mode;
    applyOptionalOutline(decorGroup, mode);
  };
  applyOutline(currentOutline);

  const applyPolicy = (policy: PerformancePolicy) => {
    const showDecor = policy.surroundings.decorations;
    decorGroup.visible = showDecor;
    decorGroup.traverse((o) => {
      if (o instanceof Mesh && !o.userData?.isOutlineHull) {
        o.castShadow = policy.surroundings.castShadows;
      }
    });
    if (snowPoints) {
      snowPoints.visible = policy.surroundings.particles;
      // Halve snowfall draw range on mobile-mid for smooth mobile frame rate
      snowPoints.geometry.setDrawRange(0, policy.tier === 'mobile-mid' ? Math.floor(snowTotalCount / 2) : snowTotalCount);
    }
    // Skill redline: mobile-low forces outline mode to 'off'
    if (policy.tier === 'mobile-low') {
      applyOptionalOutline(decorGroup, 'off');
    } else {
      applyOptionalOutline(decorGroup, currentOutline);
    }
  };
  if (initialPolicy) applyPolicy(initialPolicy);

  return {
    root,
    vibeName: id === 'hangzhou' ? '钱塘冬日' : id === 'sydney' ? '盛夏海湾' : '森林雪季',
    setFlipped(flipped: boolean) {
      if (flipped === fieldFlipped) return;
      fieldFlipped = flipped;
      fieldMat.map = flipped ? fieldTexFlipped : fieldTexNormal;
      fieldMat.needsUpdate = true;
    },
    setAtmosphere() {
      // Handled by FogExp2 & CityLightingPreset in MatchGame
    },
    setOutlineMode(mode: OutlineMode) {
      applyOutline(mode);
    },
    applyPerformancePolicy(policy: PerformancePolicy) {
      applyPolicy(policy);
    },
    update(time: number) {
      if (waterMesh) {
        waterMesh.position.y = -0.02 + Math.sin(time * 1.4) * 0.012;
      }
      if (snowPoints && snowPoints.visible) {
        snowPoints.position.y = -((time * 0.65) % 14);
        snowPoints.position.x = Math.sin(time * 0.4) * 1.2;
      }
    },
    dispose() {
      cyclorama.dispose();
      for (const t of ownedTextures) t.dispose();
      disposeTree(root);
      root.clear();
    },
  };
}
