#include "runtime.h"

static int32_t i;

int main(void) {
    TSC_INIT();
    for (i = 0; i < 3; i++) {
    }
    tsc_out_i32(i);
    tsc_out_ch('\n');
    return 0;
}
