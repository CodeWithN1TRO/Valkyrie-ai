'use strict';

// Project a linear traffic ramp through the same service model as the
// simulator. Five-second samples include both endpoints of the next 10 min.
const forecastFailure=(()=>{
  const sim=typeof module==='undefined'?{observe,healthy,apply}:require('./engine');
  return function forecastFailure(state,growth=5,action=null) {
    if (!Number.isInteger(growth) || growth<0 || growth>20)
      throw RangeError('Growth must be an integer between 0 and 20');
    if (action!==null && (!Number.isInteger(action) || action<0 || action>3))
      throw RangeError('Unknown action');
    const base=action===null?{...state}:sim.apply(state,action);
    const points=[];
    let breach=null;
    for(let seconds=0;seconds<=600;seconds+=5) {
      const requests=base.requests*(1+growth*seconds/6000);
      const sample=sim.observe({...base,requests});
      const point={seconds,requests:+requests.toFixed(2),ms:sample.ms,error:sample.error};
      if (!breach && !sim.healthy(sample)) {
        const causes=[];
        if(sample.ms>=350) causes.push('latency');
        if(sample.error>=1) causes.push('errors');
        breach={...point,causes};
      }
      points.push(point);
    }
    return {growth,action,horizonSeconds:600,breach,points};
  };
})();
if (typeof module!=='undefined') module.exports={forecastFailure};
