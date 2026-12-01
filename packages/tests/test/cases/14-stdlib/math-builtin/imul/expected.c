#include "runtime.h"
#include <math.h>

int main(void) {
    TSC_INIT();
    tsc_out_i32((int32_t)(3) * (int32_t)(4));
    tsc_out_ch('\n');
    return 0;
}
