import {it,expect} from 'vitest';
import {devicePoints} from './probe';
it('matches a wrapped single device and leaves a multi-device subcircuit unannotated',()=>{
  const op={'n.xm1.psp':{id:1},'m.xa.a':{id:2},'m.xa.b':{id:3},m2:{id:4}};
  expect(devicePoints(op,['M1','XA','M2'])).toEqual({m1:{id:1},m2:{id:4}});
});
