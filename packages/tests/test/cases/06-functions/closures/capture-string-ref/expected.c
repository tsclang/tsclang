#include "runtime.h"

static const String prefix;

static String _lambda_0_string(void *_env, String name) {
    return tsc_string_concat_n((String[]){ prefix, STR_LIT(", "), name }, 3);
}

static const String prefix = STR_LIT("Hello");

int main(void) {
    TSC_INIT();
    tsc_closure greet = {.env = NULL, .fn = (void*)_lambda_0_string};
    String _tmp_0 = ((String (*)(void *, String))greet.fn)(greet.env, STR_LIT("World"));
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    tsc_string_release(prefix);
    return 0;
}
