#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t USED = 7;
    tsc_out_i32(USED);
    tsc_out_ch('\n');
    return 0;
}
