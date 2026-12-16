import {describe,it,expect} from "vitest";
import {combinePressure,createGuardState,emptyHostReading,stepTippyGuard} from "./tippyGuard";
import {levelFromDecision} from "../obs/tippyGuard";

describe("native pressure and desktop admission",()=>{
  const tick=(state:ReturnType<typeof createGuardState>,cpuPercent:number,atMs:number)=>
    stepTippyGuard({state,host:{...emptyHostReading(),cpuPercent,memoryPercent:38},obs:null,requestedProfile:"streaming_safe",atMs});
  it("keeps CPU holds through native normal heartbeats and cooldown",()=>{
    const a=tick(createGuardState(),10,1000);
    const b=tick(a.state,10,12000);
    expect(b.decision.phase).toBe("running");
    const c=tick(b.state,80,17000);
    const native={...b.snapshot,backendGuardActive:true};
    const held=combinePressure(native,c.snapshot);
    expect(held.pressureLevel).toBe("high");
    expect(held.intensiveBlocked).toBe(true);
    expect(held.criticalPressure).toBe(false);
    expect(levelFromDecision({crashRecovery:false,emergencyActive:false,decision:c.decision,sample:c.sample})).toBe("high");
    expect(JSON.parse(c.logLine)).toMatchObject({source:"desktop-policy",transition:"suspended",cpuPercent:80,suspendCpu:70,resumeCpu:55,workerAction:"unconfirmed"});
    const d=tick(c.state,20,22000);
    expect(JSON.parse(d.logLine).transition).toBe("sample");
    expect(combinePressure(native,d.snapshot).suspendProcessing).toBe(true);
    const e=tick(d.state,20,32000);
    expect(combinePressure(native,e.snapshot).suspendProcessing).toBe(false);
    expect(JSON.parse(e.logLine).transition).toBe("running");
    expect(combinePressure({...native,emergencyActive:true,pressureLevel:"critical"},e.snapshot).pressureLevel).toBe("critical");
    expect(combinePressure(native,tick(e.state,99,37000).snapshot).criticalPressure).toBe(true);
  });
});
