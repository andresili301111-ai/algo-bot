"use strict";
const LIMITS=Object.freeze({leverage:100,maxMarginFraction:.5,riskPerTrade:.005,dailyLoss:.02,maxOpen:2,maxStopDistance:.003,minStopDistance:.0005,feeRate:.0006,slippageRate:.0002,fundingReserve:.0003});
function finite(v){return typeof v==="number"&&Number.isFinite(v);}
function entryAllowed(e,p,n){if(!finite(e)||e<=0||!finite(p)||!Number.isInteger(n)||n<0||n>=LIMITS.maxOpen)return false;return p>-(e*LIMITS.dailyLoss);}
function marginBudget(e,a){if(!finite(e)||e<=0||!finite(a)||a<0)return 0;return Math.max(0,e*LIMITS.maxMarginFraction-a);}
function stakeForRisk(e,m,d,min=null){if(![e,m,d].every(finite)||e<=0||m<=0||d<LIMITS.minStopDistance||d>LIMITS.maxStopDistance)return 0;if(min!==null&&(!finite(min)||min<0))return 0;const loss=LIMITS.leverage*(d+2*(LIMITS.feeRate+LIMITS.slippageRate)+LIMITS.fundingReserve);if(!finite(loss)||loss<=0)return 0;const stake=Math.min(e*LIMITS.riskPerTrade/loss,m);return min!==null&&stake<min?0:Math.max(0,stake);}
if(typeof window!=="undefined")Object.assign(window,{RISK_LIMITS:LIMITS,entryAllowed,marginBudget,stakeForRisk});
if(typeof module!=="undefined")module.exports={LIMITS,finite,entryAllowed,marginBudget,stakeForRisk};