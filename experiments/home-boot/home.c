// A small AArch64 Linux process that emits the two parts of the homepage.
// Its parent can inspect one shared mapping only while the child is stopped.
typedef unsigned char byte;
static long sc(long nr, long a, long b, long c, long d, long e, long f) {
    register long x0 asm("x0")=a, x1 asm("x1")=b, x2 asm("x2")=c;
    register long x3 asm("x3")=d, x4 asm("x4")=e, x5 asm("x5")=f, x8 asm("x8")=nr;
    asm volatile("svc 0" : "+r"(x0) : "r"(x1),"r"(x2),"r"(x3),"r"(x4),"r"(x5),"r"(x8) : "cc","memory");
    return x0;
}
#define call(n,a,b,c) sc(n,(long)(a),(long)(b),(long)(c),0,0,0)
static void quit(int code) {call(93,code,0,0); __builtin_unreachable();}
static void transfer(int op,int fd,byte *buf,int n) {
    while(n) {long k=call(op,fd,buf,n); if(k==-4) continue; if(k<=0) quit(2); n-=k;buf+=k;}
}
static int digit(byte c) {return c<='9' && c>='0' ? c-'0' : c>='a' && c<='f' ? c-'a'+10 : -1;}
static byte hex(int x) {return "0123456789abcdef"[x&15];}
enum { TITLE=32, SIZE=36 };
static void reply(char kind,int stage,unsigned long addr,const byte *buf) {
    byte line[3+16+1+SIZE*2+1];
    line[0]=kind;line[1]='0'+stage;line[2]=' ';
    for(int i=15;i>=0;i--) {line[3+i]=hex(addr);addr>>=4;}
    line[19]=' ';
    for(int i=0;i<SIZE;i++){line[20+i*2]=hex(buf[i]>>4);line[21+i*2]=hex(buf[i]);}
    line[20+2*SIZE]='\n';
    transfer(64,1,line,sizeof(line));
}
static void waitstate(long pid,int stopped) {
    int status;long result;
    do { result=call(260,pid,&status,2); } while(result==-4);
    if(result!=pid || (stopped ? status!=(19<<8|127) : status!=0)) quit(3);
}
void _start(void) {
    long addr=sc(222,0,4096,3,0x21,-1,0); // MAP_SHARED | MAP_ANONYMOUS
    if(addr<0) quit(1);
    byte *page=(byte *)addr, committed[SIZE]={0};
    for(int i=0;i<9;i++)page[i]="Muel Nova"[i];
    page[32]=255;page[33]=224;page[34]=102;page[35]=120;
    int pipefd[2];if(call(59,pipefd,0,0)<0) quit(1);
    long pid=call(220,17,0,0); // fork with SIGCHLD, same mapping at the same VA
    if(pid<0) quit(1);
    if(!pid) {
        call(57,pipefd[0],0,0); long self=call(172,0,0,0);
        for(int stage=0;stage<2;stage++) {
            if(call(129,self,19,0)<0)quit(1); // SIGSTOP before consuming each field
            transfer(64,pipefd[1],page+(stage?TITLE:0),stage?SIZE-TITLE:TITLE);
        }
        quit(0);
    }
    call(57,pipefd[1],0,0);
    waitstate(pid,1);
    int stage=0;
    reply('B',stage,addr,page);
    for(;;) {
        byte cmd[SIZE*2+2];int n=0;
        do {if(n==(int)sizeof(cmd))quit(4);transfer(63,0,cmd+n,1);}while(cmd[n++]!='\n');
        if(n==2 && cmd[0]=='r') {reply('M',stage,addr,page);continue;}
        if(n==SIZE*2+2 && cmd[0]=='w') {
            byte next[SIZE];
            for(int i=0;i<SIZE;i++){
                int a=digit(cmd[1+i*2]),b=digit(cmd[2+i*2]); if(a<0||b<0)quit(4);
                next[i]=(a<<4)|b;
                if(stage && i<TITLE && next[i]!=page[i])quit(4);
            }
            for(int i=stage?TITLE:0;i<SIZE;i++)page[i]=next[i];
            reply('M',stage,addr,page);continue;
        }
        if(n!=2 || (cmd[0]!='s' && cmd[0]!='c'))quit(4);
        do {
            if(call(129,pid,18,0)<0)quit(1); // SIGCONT
            transfer(63,pipefd[0],committed+(stage?TITLE:0),stage?SIZE-TITLE:TITLE);
            stage++;
            waitstate(pid,stage<2);
        }while(cmd[0]=='c' && stage<2);
        if(stage==2) {reply('D',2,addr,committed);quit(0);}
        // Use precisely the title the child has already emitted.
        for(int i=0;i<TITLE;i++)if(committed[i]!=page[i])quit(3);
        reply('B',stage,addr,page);
    }
}
