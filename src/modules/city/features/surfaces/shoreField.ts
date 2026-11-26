import { ClampToEdgeWrapping, DataTexture, LinearFilter, RedFormat, UnsignedByteType } from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { positionWorld, texture, vec2 } from 'three/tsl';
import type { CityData } from '../../model/cityData';

export type Shore = CityData['shore'];

export function createShoreTexture(shore: Shore): DataTexture {
  const shoreTexture = new DataTexture(shore.data, shore.width, shore.height, RedFormat, UnsignedByteType);
  shoreTexture.magFilter = LinearFilter;
  shoreTexture.minFilter = LinearFilter;
  shoreTexture.wrapS = ClampToEdgeWrapping;
  shoreTexture.wrapT = ClampToEdgeWrapping;
  shoreTexture.needsUpdate = true;
  return shoreTexture;
}

export function shoreDistance(shore: DataTexture, area: Shore): Node<'float'> {
  const extent = vec2(area.width * area.texelMeters, area.height * area.texelMeters);
  const shoreUv = positionWorld.xz.sub(vec2(area.minX, area.minZ)).div(extent);
  return texture(shore, shoreUv).r.mul(255).sub(128).mul(2);
}
