#include "runtime.h"

typedef int32_t UserId;

int main(void) {
    TSC_INIT();
    const UserId id = 42;
    const int32_t n = id;
    tsc_out_i32(n);
    tsc_out_ch('\n');
    return 0;
}
