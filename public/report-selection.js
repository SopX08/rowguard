// A saved-report selection is transient UI state, independent of write/replay state.
export function createReportSelection({fetchReport,onSelect,onError,onPending}){
  let generation=0,active=null;
  function invalidate(){
    generation++;
    active?.abort();active=null;
    onPending(false);
  }
  async function select(id){
    invalidate();
    const current=generation,controller=new AbortController();active=controller;
    onPending(true);
    try{
      const report=await fetchReport(id,controller.signal);
      // Aborting is best effort: a response/body callback may already have completed.
      if(current===generation)onSelect(report);
    }catch(error){
      if(current===generation&&!controller.signal.aborted)onError(error);
    }finally{
      if(current===generation){active=null;onPending(false);}
    }
  }
  return {select,invalidate};
}
