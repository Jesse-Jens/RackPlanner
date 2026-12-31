import * as THREE from 'three';

/** Values of the per-object state that the shaders understand. */
export const STATE = { normal: 0, highlighted: 1, dimmed: 2 } as const;

/**
 * Extra radius for cables on the selected path: at least two pixels thick on a 1080p screen, also
 * when the whole row is in view.
 */
const PATH_GROWTH = `float away = -(modelViewMatrix * vec4(position, 1.0)).z;
         float pathGrowth = max(1.1, away * 0.001 - aCable.y);`;

const FRAGMENT_HEAD = `
varying vec3 vTone;
varying float vState;
varying float vMetal;
uniform vec3 uDimColor;
#include <common>`;

/** Colour, dimming and glow are the same for devices and cables. */
function patchFragment(shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }): void {
  shader.uniforms.uDimColor = { value: new THREE.Color('#dfe3e8') };
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', FRAGMENT_HEAD)
    .replace(
      '#include <color_fragment>',
      `float dimmed = step(1.5, vState);
       float glowing = step(0.5, vState) - dimmed;
       diffuseColor.rgb = mix(vTone, uDimColor, dimmed * 0.7);`,
    )
    .replace(
      '#include <metalnessmap_fragment>',
      '#include <metalnessmap_fragment>\nmetalnessFactor = vMetal * (1.0 - dimmed);',
    )
    .replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vTone * glowing * 0.45;',
    );
}

/** For instanced parts: geometry has aColor, aTint and aMetal; every instance has iColor and iState. */
export function createPartMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.52 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `attribute vec3 aColor;
         attribute float aTint;
         attribute float aMetal;
         attribute vec3 iColor;
         attribute float iState;
         varying vec3 vTone;
         varying float vState;
         varying float vMetal;
         #include <common>`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vTone = mix(aColor, iColor, aTint);
         vState = iState;
         vMetal = aMetal;`,
      );
    patchFragment(shader);
  };
  material.customProgramCacheKey = () => 'rackplanner-part';
  return material;
}

/** For the merged cable mesh: colour and state come from a small texture with one texel per cable. */
export function createCableMaterial(lookup: THREE.DataTexture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.6 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCables = { value: lookup };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `attribute vec2 aCable;
         uniform sampler2D uCables;
         varying vec3 vTone;
         varying float vState;
         varying float vMetal;
         #include <common>`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         int cable = int(aCable.x + 0.5);
         int width = textureSize(uCables, 0).x;
         vec4 look = texelFetch(uCables, ivec2(cable % width, cable / width), 0);
         vTone = look.rgb;
         vState = floor(look.a * 2.0 + 0.5);
         vMetal = 0.0;
         ${PATH_GROWTH}
         // Dimmed cables become thin, so they no longer hide the path that matters.
         float grow = vState > 1.5 ? -0.6 * aCable.y : (vState > 0.5 ? pathGrowth : 0.0);
         transformed += objectNormal * grow;`,
      );
    patchFragment(shader);
  };
  material.customProgramCacheKey = () => 'rackplanner-cable';
  return material;
}

/** Dark edge around the selected path, so that grey and white cables stand out as well. */
export function createOutlineMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color: '#0b1a20', side: THREE.BackSide });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', 'attribute vec2 aCable;\n#include <common>')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         ${PATH_GROWTH}
         transformed += normal * (pathGrowth + max(0.7, away * 0.0008));`,
      );
  };
  material.customProgramCacheKey = () => 'rackplanner-outline';
  return material;
}
