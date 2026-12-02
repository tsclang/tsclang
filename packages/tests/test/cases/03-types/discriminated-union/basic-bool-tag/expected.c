#include "runtime.h"

typedef struct { bool ok; union { int32_t value; int32_t error; }; } Res;

int main(void) {
    TSC_INIT();
    Res r = { .ok = true, .value = 42 };
    if (r.ok) {
        tsc_out_i32(r.value);
        tsc_out_ch('\n');
    } else {
        tsc_out_i32(r.error);
        tsc_out_ch('\n');
    }
    return 0;
}
