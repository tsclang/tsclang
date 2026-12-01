#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t a = 2147483647;
    int32_t b = 1;
    int32_t c = 2;
    int32_t z = 0;
    MathError _math_err_0 = {0};
    int32_t _math_1;
    if (__builtin_add_overflow((int32_t)(a), (int32_t)(b), &_math_1)) { _math_err_0.operation = "add"; goto _catch_0; }
    int32_t _math_2;
    if (__builtin_mul_overflow((int32_t)((_math_1)), (int32_t)(c), &_math_2)) { _math_err_0.operation = "mul"; goto _catch_0; }
    z = _math_2;
    goto _catch_end_0;
    _catch_0:
    z = -1;
    _catch_end_0:;
    tsc_out_i32(z);
    tsc_out_ch('\n');
    return 0;
}
