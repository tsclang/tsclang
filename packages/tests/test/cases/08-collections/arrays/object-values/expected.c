#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;
typedef struct { int32_t **data; size_t length; size_t capacity; } Array_ref_i32;

int main(void) {
    TSC_INIT();
    Point p = {0};
    p.x = 10;
    p.y = 20;
    int32_t *_vals_0_data[] = {&p.x, &p.y};
    Array_ref_i32 _vals_0 = {.data = _vals_0_data, .length = 2, .capacity = 2};
    const Array_ref_i32 vals = _vals_0;
    tsc_out_u64((uint64_t)vals.length);
    tsc_out_ch('\n');
    tsc_out_i32(*vals.data[0]);
    tsc_out_ch('\n');
    tsc_out_i32(*vals.data[1]);
    tsc_out_ch('\n');
    return 0;
}
