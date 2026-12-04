#include "runtime.h"

typedef struct { int32_t x; } Obj;

int main(void) {
    TSC_INIT();
    Obj o = {0};
    o.x = 1;
    Obj p = o;
    o = (Obj){0};
    tsc_out_i32(p.x);
    tsc_out_ch('\n');
    return 0;
}
