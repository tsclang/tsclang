#include "runtime.h"

typedef struct { int32_t a; int32_t b; } _fromEntries_0;

int main(void) {
    TSC_INIT();
    _fromEntries_0 obj = {.a = 1, .b = 2};
    tsc_out_i32(obj.a);
    tsc_out_ch('\n');
    tsc_out_i32(obj.b);
    tsc_out_ch('\n');
    return 0;
}
