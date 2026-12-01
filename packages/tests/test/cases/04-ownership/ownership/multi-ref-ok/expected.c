#include "runtime.h"

typedef struct { int32_t value; } Box;

int main(void) {
    TSC_INIT();
    Box b = {0};
    b.value = 42;
    const Box *r1 = &b;
    const Box *r2 = &b;
    tsc_out_i32(r1->value);
    tsc_out_ch('\n');
    tsc_out_i32(r2->value);
    tsc_out_ch('\n');
    return 0;
}
