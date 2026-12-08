import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
const makeDraco=()=>new DRACOLoader().setDecoderPath('/draco/').setWorkerLimit(1);
let draco=makeDraco();
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setDRACOLoader(draco);
/** One loader/decoder pool; each parse owns its scene. No unbounded decoded-scene cache. */
export function createGLTFLoader():GLTFLoader{return loader;}
export function disposeGLTFDecoders():void{draco.dispose();draco=makeDraco();loader.setDRACOLoader(draco);}
