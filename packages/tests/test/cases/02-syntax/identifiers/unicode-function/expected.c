#include "runtime.h"

int32_t u0443u0434u0432u043eu0438u0442u044c_i32(int32_t u0447u0438u0441u043bu043e) {
    return u0447u0438u0441u043bu043e * 2;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(u0443u0434u0432u043eu0438u0442u044c_i32(21));
    tsc_out_ch('\n');
    return 0;
}
