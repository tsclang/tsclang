#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { int32_t _refcount; int32_t _weakcount; int32_t value; AppError err; } Node;
typedef struct { bool ok; union { Node * value; AppError error; }; } Result_Node___AppError;
typedef struct { bool ok; union { int32_t value; AppError error; }; } Result_i32_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Node_free(Node *self) {
    if (!self) return;
    AppError_free(&self->err);
}

Result_Node___AppError make_i32(int32_t tag) {
    if (tag < 0) {
        return (Result_Node___AppError){.ok = false, .error = AppError_new(STR_LIT("negative"))};
    }
    Node *n = tsc_arc_alloc(sizeof(Node));
    n->value = tag;
    { AppError _tsc_tmp = AppError_new(STR_LIT("boom")); AppError_free(&n->err); n->err = _tsc_tmp; }
    return (Result_Node___AppError){.ok = true, .value = n};
}

static void Result_Node___AppError_free(Result_Node___AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

Result_i32_AppError check_i32(int32_t tag) {
    Result_Node___AppError _res_0 = make_i32(tag);
    if (_res_0.ok) {
        Node * a = _res_0.value;
        if (a->value > 5) {
            AppError _thrown_1 = a->err;
            tsc_string_retain(_thrown_1._base.message);
            Result_Node___AppError_free(&_res_0);
            Node_free(a); tsc_arc_release(a);
            return (Result_i32_AppError){.ok = false, .error = _thrown_1};
        }
        int32_t _ret_2 = a->value;
        Result_Node___AppError_free(&_res_0);
        Node_free(a); tsc_arc_release(a);
        return (Result_i32_AppError){.ok = true, .value = _ret_2};
    } else {
        AppError e = _res_0.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
        Result_Node___AppError_free(&_res_0);
        return (Result_i32_AppError){.ok = true, .value = -1};
    }
    Result_Node___AppError_free(&_res_0);
}

static void Result_i32_AppError_free(Result_i32_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    (void)printf("sbefore=%u\n", (unsigned)tsc_debug_live_strings());
    Result_i32_AppError _res_3 = check_i32(9);
    if (_res_3.ok) {
        const int32_t r = _res_3.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    } else {
        AppError e = _res_3.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_i32_AppError_free(&_res_3);
    Result_i32_AppError _res_4 = check_i32(2);
    if (_res_4.ok) {
        const int32_t r = _res_4.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    } else {
        AppError e = _res_4.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_i32_AppError_free(&_res_4);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    (void)printf("safter=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
