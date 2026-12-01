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
    Array_string arr = {.data = _lit_0, .length = 3, .capacity = 3};
    opt_ref_string found = tsc_array_find_last_string(arr, _lambda_0_bool_adapter);
    tsc_out_str(found.has_value ? found.value->data : "null");
    tsc_out_ch('\n');
    return 0;
}
