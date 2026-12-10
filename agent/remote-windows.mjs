import {createWindowsEncoder} from './remote-windows-encoder.mjs';
export async function openDesktop({ffi,signal,encoderFactory=createWindowsEncoder}){
  signal?.throwIfAborted();
  const encoder=await encoderFactory({signal});
  try{signal?.throwIfAborted();return createDesktop({ffi,signal,encoder});}
  catch(error){encoder.close();throw error;}
}
function createDesktop({ffi,signal,encoder}){
  const user=ffi.load('user32.dll'),gdi=ffi.load('gdi32.dll');
  const metrics=user.func('int __stdcall GetSystemMetrics(int)'),getDC=user.func('void * __stdcall GetDC(void *)'),releaseDC=user.func('int __stdcall ReleaseDC(void *,void *)');
  try{user.func('void * __stdcall SetThreadDpiAwarenessContext(void *)')(-4);}catch{}
  // The virtual desktop includes every monitor, including negative origins
  // when another screen is positioned to the left or above the primary one.
  const left=metrics(76),top=metrics(77),desktopWidth=metrics(78),desktopHeight=metrics(79);
  if(desktopWidth<1||desktopHeight<1)throw new Error('Bureau interactif indisponible.');
  // Bound the native bitmap before allocation, even with several 4K displays.
  const scale=Math.min(1,8192/desktopWidth,8192/desktopHeight,Math.sqrt(32000000/(desktopWidth*desktopHeight)));
  const width=Math.max(1,Math.floor(desktopWidth*scale)),height=Math.max(1,Math.floor(desktopHeight*scale));
  const scaled=width!==desktopWidth||height!==desktopHeight;
  function checkDesktop(){if(closed||metrics(76)!==left||metrics(77)!==top||metrics(78)!==desktopWidth||metrics(79)!==desktopHeight)throw new Error('Le bureau Windows a changé ou n’est plus accessible. Reconnecte la session.');}
  // Where each monitor sits inside the captured image (primary first), found by probing the virtual desktop.
  function findScreens(){
    try{
      const fromPoint=user.func('void * __stdcall MonitorFromPoint(int64_t, uint32_t)'),getInfo=user.func('bool __stdcall GetMonitorInfoW(void *, void *)');
      const step=Math.max(40,Math.floor(Math.min(desktopWidth,desktopHeight)/20)),found=new Map();
      for(let y=top;y<top+desktopHeight;y+=step)for(let x=left;x<left+desktopWidth;x+=step){
        const handle=fromPoint(BigInt(x>>>0)+(BigInt(y)<<32n),0);if(!handle)continue;
        const info=Buffer.alloc(40);info.writeUInt32LE(40,0);if(!getInfo(handle,info))continue;
        const rect=[info.readInt32LE(4),info.readInt32LE(8),info.readInt32LE(12),info.readInt32LE(16)];
        found.set(rect.join(','),{rect,primary:(info.readUInt32LE(36)&1)===1});
      }
      const list=[...found.values()].sort((a,b)=>Number(b.primary)-Number(a.primary)||a.rect[0]-b.rect[0]||a.rect[1]-b.rect[1]).slice(0,8);
      const sx=width/desktopWidth,sy=height/desktopHeight;
      const screens=list.map(({rect:[l,t,r,b]})=>({x:Math.max(0,Math.round((l-left)*sx)),y:Math.max(0,Math.round((t-top)*sy)),w:Math.round((r-l)*sx),h:Math.round((b-t)*sy)})).map(screen=>({...screen,w:Math.min(screen.w,width-screen.x),h:Math.min(screen.h,height-screen.y)})).filter(screen=>screen.w>0&&screen.h>0);
      return screens.length>1?screens:[];
    }catch{return [];}
  }
  const screens=findScreens();
  // The encoder may shrink the image: the layout is given in the pixels of the image the viewer actually receives.
  function fitScreens(frame){const fx=frame.width/width,fy=frame.height/height;return screens.map(item=>{const x=Math.min(frame.width-1,Math.round(item.x*fx)),y=Math.min(frame.height-1,Math.round(item.y*fy));return {x,y,w:Math.max(1,Math.min(Math.round(item.w*fx),frame.width-x)),h:Math.max(1,Math.min(Math.round(item.h*fy),frame.height-y))};});}
  const createDC=gdi.func('void * __stdcall CreateCompatibleDC(void *)'),deleteDC=gdi.func('bool __stdcall DeleteDC(void *)'),select=gdi.func('void * __stdcall SelectObject(void *,void *)'),deleteObject=gdi.func('bool __stdcall DeleteObject(void *)');
  const createBitmap=gdi.func('void * __stdcall CreateDIBSection(void *,const void *,uint32_t,_Out_ void **,void *,uint32_t)'),copy=gdi.func('bool __stdcall BitBlt(void *,int,int,int,int,void *,int,int,uint32_t)');
  const stretch=gdi.func('bool __stdcall StretchBlt(void *,int,int,int,int,void *,int,int,int,int,uint32_t)');
  const info=Buffer.alloc(44);info.writeUInt32LE(40);info.writeInt32LE(width,4);info.writeInt32LE(-height,8);info.writeUInt16LE(1,12);info.writeUInt16LE(32,14);
  const screen=getDC(null),memory=createDC(screen),bits=[null],bitmap=createBitmap(screen,info,0,bits,null,0);if(!screen||!memory||!bitmap){if(bitmap)deleteObject(bitmap);if(memory)deleteDC(memory);if(screen)releaseDC(null,screen);throw new Error('Capture du bureau Windows indisponible.');}
  const previous=select(memory,bitmap),heldKeys=new Set(),heldButtons=new Set();let closed=false;
  if(scaled)gdi.func('int __stdcall SetStretchBltMode(void *,int)')(memory,3);
  const setCursor=user.func('bool __stdcall SetCursorPos(int,int)');
  const send=user.func('uint32_t __stdcall SendInput(uint32_t,const void *,int)');
  const extended=new Set([33,34,35,36,37,38,39,40,45,46,91,93]);
  function keyboard(code,down,unicode=false){const payload=Buffer.alloc(32);payload.writeUInt16LE(unicode?0:code,0);payload.writeUInt16LE(unicode?code:0,2);payload.writeUInt32LE((down?0:2)|(unicode?4:extended.has(code)?1:0),4);if(send(1,Buffer.concat([Buffer.from([1,0,0,0,0,0,0,0]),payload]),40)!==1)throw new Error('Windows bloque le contrôle de cette fenêtre. Les fenêtres élevées et sécurisées restent gérées par Windows.');}
  function mouse(flags,data=0){const payload=Buffer.alloc(32);payload.writeInt32LE(data,8);payload.writeUInt32LE(flags,12);if(send(1,Buffer.concat([Buffer.alloc(8),payload]),40)!==1)throw new Error('Souris distante indisponible.');}
  const codes={Enter:13,Escape:27,Tab:9,Backspace:8,Delete:46,Insert:45,Home:36,End:35,PageUp:33,PageDown:34,ArrowLeft:37,ArrowRight:39,ArrowUp:38,ArrowDown:40,Control:17,Alt:18,Shift:16,Meta:91,CapsLock:20,ContextMenu:93,Space:32,Minus:189,Equal:187,BracketLeft:219,BracketRight:221,Backslash:220,Semicolon:186,Quote:222,Comma:188,Period:190,Slash:191,Backquote:192};
  const code=key=>codes[key]??(/^Key[A-Z]$/.test(key)?key.charCodeAt(3):/^Digit[0-9]$/.test(key)?key.charCodeAt(5):/^F\d+$/.test(key)?111+Number(key.slice(1)):0);
  function release(){for(const value of heldKeys){try{keyboard(value,false);}catch{}}for(const value of heldButtons){try{mouse([4,64,16][value]);}catch{}}heldKeys.clear();heldButtons.clear();}
  return {
    async capture({level}={}){signal?.throwIfAborted();checkDesktop();const copied=scaled?stretch(memory,0,0,width,height,screen,left,top,desktopWidth,desktopHeight,0x40cc0020):copy(memory,0,0,width,height,screen,left,top,0x40cc0020);if(!copied)throw new Error('Le bureau Windows a changé ou n’est plus accessible. Reconnecte la session.');const bgra=Buffer.from(ffi.view(bits[0],width*height*4));const frame=await encoder.encode(bgra,width,height,level);return screens.length>1?{...frame,screens:fitScreens(frame)}:frame;},
    async input(event){signal?.throwIfAborted();if(closed)throw new Error('Session fermée.');if(event.type==='release'){release();return;}checkDesktop();if(event.type==='text'){for(let index=0;index<event.text.length;index++){const value=event.text.charCodeAt(index),special=value===10||value===9;keyboard(value===10?13:value,true,!special);keyboard(value===10?13:value,false,!special);}return;}if(event.type==='key'){const value=code(event.key);if(!value)throw new Error('Touche non prise en charge.');keyboard(value,event.down);event.down?heldKeys.add(value):heldKeys.delete(value);return;}if(!setCursor(left+Math.round(event.x*(desktopWidth-1)),top+Math.round(event.y*(desktopHeight-1))))throw new Error('Le bureau Windows ne permet pas de déplacer la souris.');if(event.type==='button'){mouse(event.down?[2,32,8][event.button]:[4,64,16][event.button]);event.down?heldButtons.add(event.button):heldButtons.delete(event.button);}else if(event.type==='wheel')mouse(0x800,-event.delta*120);},
    async close(){if(closed)return;closed=true;try{release();select(memory,previous);deleteObject(bitmap);deleteDC(memory);releaseDC(null,screen);}finally{encoder.close();}}
  };
}
