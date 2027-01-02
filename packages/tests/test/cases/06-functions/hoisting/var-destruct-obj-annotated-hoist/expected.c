#include "runtime.h"

typedef struct { int32_t x; } Pt;

int32_t f_Pt(Pt p) {
    int32_t x = 0;
    int32_t out = x;
    x = p.x;
    p = (Pt){0};
    return (int32_t)((uint32_t)out + (uint32_t)x);
}

int main(void) {
    TSC_INIT();
    Pt p = {0};
    p.x = 7;
    tsc_out_i32(f_Pt(p));
    tsc_out_ch('\n');
    p = (Pt){0};
    return 0;
}
