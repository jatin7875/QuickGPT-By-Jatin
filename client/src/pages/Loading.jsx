import React, { useEffect } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAppContext } from '../context/AppContext';

const Loading = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const { axios, fetchUser, token } = useAppContext();
  const transactionId = searchParams.get('transactionId');

  useEffect(() => {
    if (pathname !== '/loading') return undefined;

    let cancelled = false;
    let timer;
    let attempts = 0;

    const finish = async (destination, message, isError = false) => {
      if (cancelled) return;
      if (message) {
        isError ? toast.error(message) : toast.success(message);
      }
      await fetchUser();
      if (!cancelled) navigate(destination, { replace: true });
    };

    const checkPayment = async () => {
      if (cancelled) return;

      if (!transactionId) {
        await finish('/', 'Payment reference is missing', true);
        return;
      }

      attempts += 1;
      try {
        const { data } = await axios.get(`/api/credit/status/${transactionId}`, {
          headers: { Authorization: token },
        });

        if (data.success && data.status === 'completed') {
          await finish('/', 'Credits added successfully');
          return;
        }

        if (data.success && data.status === 'failed') {
          await finish('/credits', 'Payment was not completed', true);
          return;
        }
      } catch {
        if (attempts >= 30) {
          await finish('/credits', 'Unable to confirm payment status', true);
          return;
        }
      }

      if (!cancelled && attempts < 30) {
        timer = setTimeout(checkPayment, 2000);
      } else if (!cancelled) {
        await finish('/credits', 'Payment confirmation is taking longer than expected', true);
      }
    };

    checkPayment();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [axios, fetchUser, navigate, pathname, token, transactionId]);

  return (
    <div className="bg-gradient-to-b from-[#531B81] to-[#29184B] flex items-center justify-center h-screen w-screen text-white text-2xl">
      <div className="w-10 h-10 rounded-full border-4 border-white border-t-transparent animate-spin"></div>
    </div>
  );
};

export default Loading;
