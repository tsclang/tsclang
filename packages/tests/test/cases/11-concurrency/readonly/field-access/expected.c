#include "runtime.h"

typedef struct { int32_t x; int32_t y; int32_t z; } Vec;

void describe_Readonly_Vec(Vec v) {
    tsc_out_i32(v.x);
    tsc_out_ch('\n');
    tsc_out_i32(v.y);
    tsc_out_ch('\n');
    tsc_out_i32(v.z);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    Vec vec = { .x = 0, .y = 0, .z = 0 };
    vec.x = 1;
    vec.y = 2;
    vec.z = 3;
    describe_Readonly_Vec(vec);
    return 0;
}
