#include "runtime.h"

static String _lambda_0_string(void *_env, String acc, String *s) {
    return tsc_string_concat(acc, (*s));
}

static String _lambda_0_string_adapter(String _p0, String * _p1) {
    return _lambda_0_string(((void *)0), _p0, _p1);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 3, .capacity = 3};
    const String result = tsc_array_reduce_string_string(arr, _lambda_0_string_adapter, STR_LIT(""));
    tsc_out_string(result);
    tsc_out_ch('\n');
    tsc_string_release(result);
    tsc_array_free_string(&arr);
    return 0;
}
