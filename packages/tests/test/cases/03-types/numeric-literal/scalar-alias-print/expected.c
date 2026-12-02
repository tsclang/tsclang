#include "runtime.h"

typedef int32_t UserId;

int main(void) {
    TSC_INIT();
    const UserId id = 42;
    tsc_out_i32(id);
    tsc_out_ch('\n');
    return 0;
}
