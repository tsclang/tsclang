#include "runtime.h"

typedef struct { bool has_value; String *value; } opt_ref_string;

static bool _lambda_0_bool(void *_env, String *s) {
    return s->length > 1;
}

static bool _lambda_0_bool_adapter(String * _p0) {
    return _lambda_0_bool(((void *)0), _p0);
}

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("bb"), STR_LIT("c")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(3 * sizeof(String));
    memcpy(_d_1, _lit_0, 3 * sizeof(String));
    Array_string arr = {.data = _d_1, .length = 3, .capacity = 3};
    opt_ref_string found = tsc_array_find_last_string(arr, _lambda_0_bool_adapter);
    tsc_out_str(found.has_value ? found.value->data : "null");
    tsc_out_ch('\n');
    tsc_array_free_string(&arr);
    return 0;
}
