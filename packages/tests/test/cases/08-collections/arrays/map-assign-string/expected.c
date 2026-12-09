#include "runtime.h"

static String _lambda_0_string(void *_env, String *s) {
    tsc_string_retain((*s));
    const String x = (*s);
    return x;
}

static String _lambda_0_string_adapter(String * _p0) {
    return _lambda_0_string(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("hello"), STR_LIT("world")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 2, .capacity = 2};
    Array_string result = tsc_array_map_string_string(arr, _lambda_0_string_adapter);
    tsc_out_string(result.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(result.data[1]);
    tsc_out_ch('\n');
    tsc_array_free_string(&result);
    tsc_array_free_string(&arr);
    return 0;
}
