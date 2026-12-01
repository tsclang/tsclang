#include "runtime.h"

typedef struct { int32_t x; } Box;

const Box *getRef_ref_Box(const Box *b) {
    return b;
}

int main(void) {
    TSC_INIT();
    Box box = {0};
    box.x = 42;
    {
        const Box *r = getRef_ref_Box(&box);
        tsc_out_i32(r->x);
        tsc_out_ch('\n');
    }
    box.x = 99;
    tsc_out_i32(box.x);
    tsc_out_ch('\n');
    return 0;
}
