#include "runtime.h"

static void _lambda_0_void(void *_env, String *s) {
    tsc_out_str(s->data);
    tsc_out_ch('\n');
}

static void _lambda_0_void_adapter(String * _p0) {
    _lambda_0_void(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("hello"), STR_LIT("world")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 2, .capacity = 2};
    tsc_array_foreach_string(arr, _lambda_0_void_adapter);
    tsc_array_free_string(&arr);
    return 0;
}
