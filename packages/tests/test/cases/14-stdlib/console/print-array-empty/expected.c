#include "runtime.h"

typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

int main(void) {
    TSC_INIT();
    Array_i32 a = {.data = NULL, .length = 0, .capacity = 0};
    tsc_out_str(a.length > 0 ? "[ " : "[");
    for (size_t _p_i0 = 0; _p_i0 < a.length; _p_i0++) {
        if (_p_i0 > 0) { tsc_out_str(", "); }
        tsc_out_i32(a.data[_p_i0]);
    }
    tsc_out_str(a.length > 0 ? " ]" : "]");
    tsc_out_ch('\n');
    return 0;
}
