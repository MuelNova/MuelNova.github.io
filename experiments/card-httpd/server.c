// Two immutable URL mappings for the visitor's card. Linux/AArch64, no libc.
// Files are re-read on every request. Only guest loopback can reach this socket.
typedef unsigned long usize;
static inline long sc(long nr,long a,long b,long c,long d,long e,long f) {
    register long r0 __asm__("x0")=a, r1 __asm__("x1")=b, r2 __asm__("x2")=c;
    register long r3 __asm__("x3")=d, r4 __asm__("x4")=e, r5 __asm__("x5")=f, r8 __asm__("x8")=nr;
    __asm__ volatile("svc 0" : "+r"(r0) : "r"(r1),"r"(r2),"r"(r3),"r"(r4),"r"(r5),"r"(r8) : "memory","cc");
    return r0;
}
#define call(n,a,b,c) sc(n,(long)(a),(long)(b),(long)(c),0,0,0)
static usize length(const char *s) {usize n=0;while(s[n])n++;return n;}
static int prefix(const char *s,const char *p,usize size) {
    for(usize i=0;p[i];i++) if (i>=size || s[i]!=p[i]) return 0;
    return 1;
}
static int sendall(long fd,const char *s,usize n) {
    while(n) {
        long q=sc(206,fd,(long)s,n,0x4000,0,0); // sendto / MSG_NOSIGNAL
        if(q==-4)continue;
        if(q<=0)return 0;
        s+=q;n-=q;
    }
    return 1;
}
static void header(long fd,const char *s) {sendall(fd,s,length(s));}
static void serve(long fd) {
    char request[1024], body[8192], digits[8]; usize used=0,bytes=0;
    // The actual client sends GET with default headers, never a request body.
    // Consume the complete header block before closing; unread input on a TCP
    // socket may cause an RST before the client has received the entire reply.
    int complete=0;
    while(used<sizeof(request) && !complete) {
        long got=call(63,fd,request+used,sizeof(request)-used);
        if(got==-4)continue;
        if(got<=0)return;
        usize old=used;used+=got;
        for(usize i=old>3?old-3:0;i+3<used;i++)
            if(request[i]=='\r'&&request[i+1]=='\n'&&request[i+2]=='\r'&&request[i+3]=='\n'){complete=1;break;}
    }
    const char *path=0, *type=0;
    if(complete && prefix(request,"GET /index.html HTTP/1.",used)){path="/site/card/index.html";type="text/html";}
    if(complete && prefix(request,"GET /style.css HTTP/1.",used)){path="/site/card/style.css";type="text/css";}
    long file=path?call(56,-100,path,0x20800):-1; // openat / O_NOFOLLOW | O_NONBLOCK
    if(file<0){header(fd,"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");return;}
    while(bytes<sizeof(body)){
        long n=call(63,file,body+bytes,sizeof(body)-bytes); if(n==-4)continue;
        if(n<0){bytes=sizeof(body);break;}if(n==0)break;bytes+=n;
    }
    call(57,file,0,0);
    if(bytes==sizeof(body)){header(fd,"HTTP/1.1 413 Content Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");return;}
    header(fd,"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: ");header(fd,type);
    header(fd,"; charset=utf-8\r\nContent-Length: ");
    usize pos=sizeof(digits), n=bytes;
    do {digits[--pos]='0'+(char)(n%10);n/=10;}while(n);
    sendall(fd,digits+pos,sizeof(digits)-pos);header(fd,"\r\n\r\n");sendall(fd,body,bytes);
}
__attribute__((noreturn)) void _start(void) {
    // Native AF_INET = 2, network order for port 8719 and the loopback address.
    const unsigned char addr[16]={2,0,0x22,0x0f,127,0,0,1,0,0,0,0,0,0,0,0};
    const int one=1;
    long fd=call(198,2,1,0); // socket(AF_INET, SOCK_STREAM, 0)
    if(fd<0)goto fail;
    sc(208,fd,1,2,(long)&one,sizeof(one),0); // setsockopt(SO_REUSEADDR)
    if(call(200,fd,addr,sizeof(addr))<0 || call(201,fd,4,0)<0)goto fail;
    long child=sc(220,17,0,0,0,0,0); // clone(SIGCHLD): return success only after listen
    if(child<0)goto fail;
    if(child>0){call(93,0,0,0);__builtin_unreachable();}
    for(;;){
        long client=call(202,fd,0,0); if(client==-4)continue; if(client<0)break;
        const long timeout[2]={2,0};
        sc(208,client,1,20,(long)timeout,sizeof(timeout),0); // SO_RCVTIMEO
        sc(208,client,1,21,(long)timeout,sizeof(timeout),0); // SO_SNDTIMEO
        serve(client);call(57,client,0,0);
    }
fail:
    call(93,1,0,0);__builtin_unreachable();
}
