#include "runtime.h"

typedef struct { char a; char b; uint8_t n; } Pair;

void _tsc_main(void) {
    Pair p = { .a = 120, .b = 121, .n = 65 };
    tsc_out_ch(p.a);
    tsc_out_ch(' ');
    tsc_out_ch(p.b);
    tsc_out_ch(' ');
    tsc_out_u32((unsigned)p.n);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
