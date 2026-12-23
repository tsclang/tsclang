#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t arr[3] = {10, 20, 30};
    arr[1] = 99;
    tsc_out_i32(arr[1]);
    tsc_out_ch('\n');
    return 0;
}
