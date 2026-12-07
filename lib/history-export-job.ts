import {spawn, type ChildProcess} from 'node:child_process';
import path from 'node:path';

type Job = {file:string;member:string;day:string;signal?:AbortSignal;cancelled:boolean;resolve:(bytes:Uint8Array)=>void;reject:(error:Error)=>void;detach:()=>void};
const waiting:Job[]=[];
let active:{job:Job;child:ChildProcess}|null=null;
process.once('exit',()=>active?.child.kill('SIGTERM'));
function pump() {
    if(active)return;
    const job=waiting.shift();if(!job)return;
    if(job.cancelled){pump();return;}
    let child:ChildProcess;
    try {
        child=spawn(process.execPath,[path.join(process.cwd(),'scripts/history-export-worker.mjs')],{serialization:'advanced',windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
    }catch(error){job.detach();job.reject(error as Error);queueMicrotask(pump);return;}
    active={job,child};
    let bytes:Uint8Array|undefined,error:Error|undefined;
    const timeout=setTimeout(()=>{error=Error('O relatório excedeu o tempo de geração. Tente um período menor.');child.kill('SIGTERM');},120000);
    child.once('message',(message:{bytes?:Uint8Array;error?:string})=>{bytes=message.bytes;if(message.error)error=Error(message.error);});
    child.once('error',e=>{error=e;});
    child.once('close',()=>{
        clearTimeout(timeout);job.detach();active=null;
        if(!job.cancelled){if(error||!bytes)job.reject(error??Error('Não foi possível gerar o relatório. Tente novamente.'));else job.resolve(bytes);}
        pump();
    });
    child.send({file:job.file,member:job.member,day:job.day},error=>{if(error){child.kill('SIGTERM');}});
}
export function generateHistoryExport(member:string,day:string,signal?:AbortSignal):Promise<Uint8Array> {
    if(signal?.aborted)return Promise.reject(Error('Exportação cancelada.'));
    if(waiting.length>=16)return Promise.reject(Error('Há muitos relatórios em geração. Aguarde e tente novamente.'));
    return new Promise((resolve,reject)=>{
        const job:Job={file:path.join(path.resolve(process.env.GUICHE_DATA_DIR||'.local-data'),'guiche.sqlite'),member,day,signal,cancelled:false,resolve,reject,detach:()=>signal?.removeEventListener('abort',cancel)};
        const cancel=()=>{
            job.cancelled=true;job.detach();
            if(active?.job===job)active.child.kill('SIGTERM');else{const index=waiting.indexOf(job);if(index>=0)waiting.splice(index,1);}
            reject(Error('Exportação cancelada.'));
        };
        signal?.addEventListener('abort',cancel,{once:true});waiting.push(job);pump();
    });
}
