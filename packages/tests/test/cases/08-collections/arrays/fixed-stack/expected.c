#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t arr[3] = {10, 20, 30};
    tsc_out_i32(arr[0]);
    tsc_out_ch('\n');
    tsc_out_i32(arr[2]);
    tsc_out_ch('\n');
    return 0;
}
