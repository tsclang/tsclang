#include "runtime.h"

typedef struct { int32_t x; } P;
typedef struct { P *data; size_t length; size_t capacity; } Array_P;

#define tsc_array_free_P(arr) do { Array_P *_a_ = (arr); if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)

int main(void) {
    TSC_INIT();
    P _lit_0[] = {{ .x = 1 }, { .x = 1 }};
    P *_d_1 = (P*)_tsc_arr_data_alloc(2 * sizeof(P));
    memcpy(_d_1, _lit_0, 2 * sizeof(P));
    Array_P a = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_out_str(a.length > 0 ? "[ " : "[");
    for (size_t _p_i2 = 0; _p_i2 < a.length; _p_i2++) {
        if (_p_i2 > 0) { tsc_out_str(", "); }
        tsc_out_str("P { ");
        tsc_out_str("x: ");
        tsc_out_i32(a.data[_p_i2].x);
        tsc_out_str(" }");
    }
    tsc_out_str(a.length > 0 ? " ]" : "]");
    tsc_out_ch('\n');
    tsc_array_free_P(&a);
    return 0;
}
