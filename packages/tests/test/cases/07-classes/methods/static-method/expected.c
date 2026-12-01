#include "runtime.h"

static int32_t MathUtils_add(int32_t a, int32_t b) {
    return (int32_t)((uint32_t)a + (uint32_t)b);
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(MathUtils_add(3, 4));
    tsc_out_ch('\n');
    return 0;
}
