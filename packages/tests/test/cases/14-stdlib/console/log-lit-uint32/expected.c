#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_u32(2147483648u);
    tsc_out_ch('\n');
    tsc_out_u32(4294967295u);
    tsc_out_ch('\n');
    return 0;
}
