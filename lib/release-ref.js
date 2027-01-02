// A public viewer must pin one immutable release before loading any files.
// Only direct ref transport errors are marked by the caller; authorization
// and normal browser-session errors must pass through without another retry.
const REF_TIMEOUTS=[6000,12000];
const SHA=/^[0-9a-f]{40}$/;
const TRANSIENT=new Set([500,502,503,504,520,521,522,523,524]);

export class RefTransportFailure extends Error {
  constructor(cause) {super("Release reference transport failed",{cause});this.name="RefTransportFailure";}
}
export function markRefTransportFailure(err) {
  return err?.name==="AbortError" || err instanceof TypeError ? new RefTransportFailure(err) : err;
}

// /ref wraps an upstream GitHub non-200 or invalid SHA in HTTP 502.
// Never retry a wrapped authorization, rate limit, invalid 200, or other
// permanent upstream failure simply because its outer status is 502.
function refStatus(response,text) {
  const upstream=response.status===502 && /^GitHub answered (\d{3}) for main$/.exec(text);
  const status=upstream?Number(upstream[1]):response.status;
  const detail=upstream?"upstream HTTP "+status:"HTTP "+status;
  return {transient:TRANSIENT.has(status) && text!=="Sessions are not configured",detail};
}

export async function resolveImmutableReleaseRef(getRef) {
  for(const [i,timeout] of REF_TIMEOUTS.entries()) {
    const retry=i===0;
    let response, text;
    try {
      response=await getRef(timeout);
      text=(await response.text()).trim();
    } catch(error) {
      if(error instanceof RefTransportFailure){
        if(retry)continue;
        throw new Error("Could not resolve an immutable release after two attempts. Try again.",{cause:error});
      }
      // Explicit Worker refusal, a browser check that failed, or an
      // unexpected error is terminal; do not initiate another check.
      throw error;
    }
    if(response.ok) {
      if(SHA.test(text))return text;
      throw new Error("Release service returned an invalid commit. Try again.");
    }
    const {transient,detail}=refStatus(response,text);
    if(transient && retry)continue;
    throw new Error("Could not resolve an immutable release ("+detail+"). Try again.");
  }
}
